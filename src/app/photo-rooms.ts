/**
 * 逐图空间标签的页面侧解析。
 *
 * 优先级：
 *   1. 用户在上传时手选的空间（photo.room）始终为准；
 *   2. 未手选时，采用模型返回的有效 photoRooms 标签（按 photoId 关联）；
 *   3. 模型缺失或返回 unknown 时，统一回退为「未分类」。
 *
 * 这里只做纯函数映射，不接触 DOM，便于在 node --test 下验收四种场景。
 */

export const UNCLASSIFIED_ROOM = "未分类";

/** 模型 room 枚举到页面中文标签的映射；不在表里的枚举视为无效。 */
export const ROOM_LABELS: Record<string, string> = {
  living_room: "客厅",
  bedroom: "卧室",
  kitchen: "厨房",
  bathroom: "卫生间",
  dining_room: "餐厅",
  balcony: "阳台",
  hallway: "走廊",
  entryway: "玄关",
  study: "书房",
};

export interface ResolvedPhotoInput {
  id: string;
  room?: string | null;
}

export interface ModelPhotoRoom {
  photoId: string;
  room: string;
}

/**
 * 返回与 photos 输入顺序一一对应的展示标签数组。
 * 标签关联用的是预处理后的 photoId（=== 页面照片 id），不依赖模型返回顺序。
 */
export function resolvePhotoRooms(
  photos: readonly ResolvedPhotoInput[],
  modelRooms?: readonly ModelPhotoRoom[] | null,
): string[] {
  const byId = new Map<string, string>();
  for (const row of modelRooms ?? []) {
    if (!row || typeof row.photoId !== "string" || typeof row.room !== "string") continue;
    if (row.room === "unknown") continue;
    const label = ROOM_LABELS[row.room];
    if (label) byId.set(row.photoId, label);
  }
  return photos.map((photo) => {
    const manual = (photo.room ?? "").trim();
    if (manual) return manual;
    return byId.get(photo.id) ?? UNCLASSIFIED_ROOM;
  });
}
