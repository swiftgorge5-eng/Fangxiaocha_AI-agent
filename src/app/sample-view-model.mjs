import { verificationObservations } from './verification.ts';

// Old saved examples may omit optional observation arrays.
export function normalizeSampleRooms(rooms, names) {
  const selected = Array.isArray(names) ? rooms.filter(room => names.includes(room.name)) : rooms;
  return selected.map(room => ({
    ...room,
    ...Object.fromEntries(['metrics', 'features', 'risks', 'limits', 'highlights'].map(key =>
      [key, Array.isArray(room[key]) ? room[key] : []])),
  }));
}

export function filterRecords(records, favoritesOnly, type = 'all') {
  return records.filter(record => (!favoritesOnly || record.favorite) &&
    (type === 'all' || record.type === type));
}

/**
 * 统一「待核实项」口径（BUG-003）：仅统计带有效现场建议（advice）的待核实条目，
 * 供报告页统计、看房清单与 JSON 导出共用。
 */
export function pendingVisitItems(report, rooms) {
  if (!report) return [];
  if (report.demo && Array.isArray(rooms)) {
    return rooms.flatMap(room =>
      (Array.isArray(room?.risks) ? room.risks : [])
        .filter(item => typeof item?.[3] === 'string' && item[3].trim().length > 0)
        .map(item => [`${room.name} · ${item[1]}`, item[3].trim()]),
    );
  }
  return verificationObservations(report)
    .filter(item => typeof item?.advice === 'string' && item.advice.trim().length > 0)
    .map(item => {
      const photo = report.photos?.[item.photoIndex];
      return [`${photo?.room || '未分类'} · ${item.title || '待现场核实'}`, item.advice.trim()];
    });
}

export function countPending(report, rooms) {
  return pendingVisitItems(report, rooms).length;
}

/**
 * 拆分真实看房记录与预设示例（BUG-006）：
 * 收藏某个预设示例后，只覆盖该示例的保存状态，其余预设示例始终保留，真实记录单独展示。
 */
export function partitionRecordsWithExamples(savedRecords, presetExamples) {
  const saved = Array.isArray(savedRecords) ? savedRecords : [];
  const presets = Array.isArray(presetExamples) ? presetExamples : [];
  const presetIds = new Set(presets.map(item => item.id));
  const savedExampleById = new Map();
  const realRecords = [];

  for (const record of saved) {
    if (!record) continue;
    if (record.demo || presetIds.has(record.id)) {
      savedExampleById.set(record.id, record);
    } else {
      realRecords.push(record);
    }
  }

  const examples = presets.map(preset => {
    const stored = savedExampleById.get(preset.id);
    return stored
      ? { ...preset, ...stored, demo: true, homeExample: preset.homeExample ?? stored.homeExample }
      : preset;
  });

  return { realRecords, examples };
}
