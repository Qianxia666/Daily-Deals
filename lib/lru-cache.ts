/**
 * 定容 + 过期时间的进程内 LRU 缓存。
 *
 * 之前的写法是 `Map` 配 `if (size > 500) cache.clear()`：一旦触顶就把整个缓存清空，
 * 命中率断崖式归零；`Map` 本身也只会增长，没有任何淘汰顺序。
 * 这里用「Map 保持插入序 + 命中后重新插入」实现 O(1) 的 LRU：
 * 容量恒定，每次只淘汰最久未使用的一条，过期条目在读取时顺手删除。
 */

/** 缓存值必须自带过期时间戳（毫秒）。 */
export interface TtlEntry {
  expiresAt: number;
}

export class TtlLruCache<V extends TtlEntry> {
  private readonly store = new Map<string, V>();
  private readonly max: number;

  constructor(max: number) {
    if (!Number.isFinite(max) || max < 1) {
      throw new RangeError(`TtlLruCache 容量必须为正整数，收到 ${max}`);
    }
    this.max = Math.floor(max);
  }

  /** 命中且未过期时把条目移到队尾（队首即最久未使用项）；过期条目顺手删除。 */
  private touch(key: string): V | undefined {
    const hit = this.store.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    // 重新插入以移动到队尾，队首即最久未使用项。
    this.store.delete(key);
    this.store.set(key, hit);
    return hit;
  }

  /** 读取并刷新 LRU 位置；已过期视为未命中并删除。 */
  get(key: string): V | undefined {
    return this.touch(key);
  }

  /** 写入并按需淘汰最久未使用的条目，容量恒不超过 max。 */
  set(key: string, value: V): void {
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, value);
    while (this.store.size > this.max) {
      const oldest = this.store.keys().next();
      if (oldest.done) break;
      this.store.delete(oldest.value);
    }
  }

  /**
   * 存在性判断。命中同样刷新 LRU 位置：`has()` 在调用方眼里只是探活，
   * 不刷新会让「刚确认存在的 key」被当成最旧项淘汰。
   */
  has(key: string): boolean {
    return this.touch(key) !== undefined;
  }

  delete(key: string): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
