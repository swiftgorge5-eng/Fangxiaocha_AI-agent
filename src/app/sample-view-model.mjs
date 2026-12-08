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
