import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

process.env.DATABASE_PATH = path.join(
  mkdtempSync(path.join(tmpdir(), 'dd-vocab-')),
  'app.db',
);

let settings: typeof import('@/lib/runtime-settings');
let db: typeof import('@/lib/db');

beforeAll(async () => {
  settings = await import('@/lib/runtime-settings');
  db = await import('@/lib/db');
});

/**
 * 后台「AI 标签词表」保存后必须原样生效：
 * 之前转正标签会被重新合并进来，管理员看到的是「旧词还在，改不过来」。
 */
describe('标签词表保存', () => {
  it('保存后立即按提交内容读取，后台展示值一致', () => {
    const err = settings.saveRuntimeSettings({
      AI_TAG_VOCABULARY: '新品甲\n新品乙\n新品丙',
    });
    expect(err).toBeNull();
    expect(settings.getAiTagVocabulary()).toEqual(['新品甲', '新品乙', '新品丙']);

    const field = settings
      .getRuntimeAdminFields()
      .find((item) => item.key === 'AI_TAG_VOCABULARY');
    expect(field?.value).toBe('新品甲\n新品乙\n新品丙');
    expect(field?.source).toBe('admin');
  });

  it('不在新词表里的转正标签会被移除，不再合并回来', () => {
    db.promoteTag('旧品牌甲');
    expect(settings.getAiTagVocabulary()).toContain('旧品牌甲');

    settings.saveRuntimeSettings({ AI_TAG_VOCABULARY: '新词甲\n新词乙' });
    const dropped = db.retainPromotedTags(settings.getSavedTagVocabulary());

    expect(dropped).toBe(1);
    expect(settings.getAiTagVocabulary()).toEqual(['新词甲', '新词乙']);
  });

  it('180 条词表完整保存，不做截断', () => {
    const words = Array.from({ length: 180 }, (_, index) => `品类词${index + 1}`);
    const err = settings.saveRuntimeSettings({
      AI_TAG_VOCABULARY: words.join('\n'),
    });
    expect(err).toBeNull();
    expect(settings.getAiTagVocabulary()).toEqual(words);
  });
});
