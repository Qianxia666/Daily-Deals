/**
 * 文本长度与条数上限的单一来源。
 *
 * 重要：TAG_VOCABULARY_MAX 与 DESCRIPTION_PREVIEW_CHARS 数值都是 800，
 * 但语义完全不同——前者是「标签数组元素个数上限」，后者是「描述字符串截断长度
 * （字符数，按 UTF-16 code unit 计）」。
 * 二者不得合并成同一个常量，否则改动一个会静默改变另一个的行为。
 */

/** 标签长度下限：字符数（trim 之后按 UTF-16 code unit 计）。 */
export const TAG_MIN_LENGTH = 2;

/** 标签长度上限：字符数（trim 之后按 UTF-16 code unit 计）。 */
export const TAG_MAX_LENGTH = 12;

/** 受控标签词表条目上限：条目数（数组元素个数），不是字符数。 */
export const TAG_VOCABULARY_MAX = 800;

/** 送进模型提示词的描述预览截断长度：字符数（按 UTF-16 code unit 计），不是条目数。 */
export const DESCRIPTION_PREVIEW_CHARS = 800;

/**
 * 转正标签存档上限：条目数（数组元素个数），不是字符数。
 *
 * 与 TAG_VOCABULARY_MAX（800）的关系：转正标签会经 lib/runtime-settings.ts:277
 * 与基本词表合并后再按 800 截断，合并顺序是 [...基本词表, ...转正标签]——
 * 基本词表（DEFAULT_TAG_VOCABULARY，68 条）占前 68 位，转正标签接在后面。
 * 因此「基本标签被挤掉」在数学上不可能发生（前 68 位恒被基本词表占据），
 * 真正承担截断风险的是转正标签：只要 68 + 转正条数 > 800，位于尾部的转正
 * 标签就会被 slice 丢弃。要守住的不变式是「已存档的转正标签全部进入合并结果」，
 * 即 PROMOTED_TAGS_MAX ≤ 800 − 68 = 732。取 200 时 200 + 68 = 268 远小于 800，
 * 余量充足；本上限必须明显小于 TAG_VOCABULARY_MAX 减去基本词表条数，
 * 不得与 TAG_VOCABULARY_MAX 合并。
 *
 * 读侧 lib/db.ts readPromotedTags 仍按 TAG_VOCABULARY_MAX（800）做防御性截断，
 * 目的是拦住被人工改库注入的超长数组，正常写入路径不会触到它。
 */
export const PROMOTED_TAGS_MAX = 200;
