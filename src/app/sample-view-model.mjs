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

// Saved samples carry demo:true, older ones are only recognizable by matching a built-in example id.
export function isExampleRecord(record, examples = []) {
  return Boolean(record) && (record.demo === true || examples.some(example => example.id === record.id));
}

// Picks the records a list page should render. While no real user record exists the full set of
// built-in examples is always kept, with saved sample state (favorite, etc.) merged in by id, so
// favoriting one sample never hides the others.
export function selectRecordSource({ records = [], examples = [], makeExample, loading = false, error = '' } = {}) {
  const saved = Array.isArray(records) ? records : [];
  const list = Array.isArray(examples) ? examples : [];
  const toRecord = typeof makeExample === 'function' ? makeExample : example => ({ ...example, demo: true });
  const real = saved.filter(record => !isExampleRecord(record, list));
  if (loading || error || real.length) return { source: saved, showExamples: false };
  const source = list.map(example => {
    const base = toRecord(example);
    const stored = saved.find(record => record.id === base.id);
    return stored ? { ...base, ...stored } : base;
  });
  return { source, showExamples: true };
}
