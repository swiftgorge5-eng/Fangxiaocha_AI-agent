export interface CommunityLike {
  id: string;
  name: string;
  city?: string;
  district?: string;
  address?: string;
  addresses?: string[];
  aliases?: string[];
  members?: string[];
  recordIds?: string[];
  recordCount?: number;
  joint?: boolean;
}

export interface CorpusRecordLike {
  id: string;
  city?: string;
  district?: string;
  entity_name?: string;
  address?: string;
  entity_aliases?: string[];
  entity_members?: string[];
  communityId?: string;
}

export interface AppGroup {
  key: string;
  name: string;
  city: string;
  district: string;
  address: string;
  joint: boolean;
  aliases: string[];
  members: string[];
  records: CorpusRecordLike[];
  recordCount: number;
  community?: CommunityLike;
}

export function groupsFromCommunities(communities: readonly CommunityLike[]): AppGroup[] {
  return communities.map((community) => ({
    key: community.id,
    name: community.name,
    city: community.city ?? "上海市",
    district: community.district ?? "",
    address: community.address ?? community.addresses?.[0] ?? "",
    joint: Boolean(community.joint),
    aliases: Array.isArray(community.aliases) ? community.aliases : [],
    members: Array.isArray(community.members) ? community.members : [],
    records: [],
    recordCount: community.recordCount ?? 0,
    community,
  }));
}

export function groupsFromCorpus(corpus: readonly CorpusRecordLike[]): AppGroup[] {
  const grouped = new Map<string, AppGroup>();
  for (const item of corpus) {
    const key = [item.city, item.district, item.entity_name, item.address ?? ""].join("|");
    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        name: item.entity_name ?? "",
        city: item.city ?? "上海市",
        district: item.district ?? "",
        address: item.address ?? "",
        joint: Boolean(item.entity_members?.length),
        aliases: [],
        members: [],
        records: [],
        recordCount: 0,
      });
    }
    const group = grouped.get(key);
    if (!group) continue;
    group.records.push(item);
    for (const alias of item.entity_aliases ?? []) {
      if (alias && !group.aliases.includes(alias)) group.aliases.push(alias);
    }
    for (const member of item.entity_members ?? []) {
      if (member && !group.members.includes(member)) group.members.push(member);
    }
    group.recordCount = group.records.length;
  }
  return [...grouped.values()];
}

export function recordsForGroup(group: AppGroup, corpus: readonly CorpusRecordLike[]): CorpusRecordLike[] {
  if (Array.isArray(group.records) && group.records.length) return group.records;
  const ids = new Set(group.community?.recordIds ?? []);
  if (ids.size) return corpus.filter((record) => ids.has(record.id));
  return corpus.filter((record) => record.communityId === group.key);
}
