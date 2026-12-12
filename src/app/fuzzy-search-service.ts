/**
 * 前端模糊搜索服务适配器：挂载到 window.HomeSafeFuzzySearch，供 app.js 同步调用。
 * 按 groups 数组引用做 WeakMap 缓存，确保 1000+ 小区只建一次拼音与规范化索引。
 */

import {
  diagnoseEmptySearch,
  type EmptySearchDiagnosis,
  type EmptySearchDiagnosisInput,
} from "../evidence/empty-search-guidance.ts";
import {
  createFuzzySearchIndex,
  highlightMatchedText,
  type CommunityEntry,
  type FuzzyMatchReason,
  type FuzzySearchIndex,
  type FuzzySearchOptions,
} from "../evidence/fuzzy-search.ts";

export interface AppCorpusGroup {
  key: string;
  name: string;
  city?: string;
  district?: string;
  address?: string;
  joint?: boolean;
  aliases?: string[];
  members?: string[];
  records: unknown[];
}

export interface FuzzyGroupHit {
  group: AppCorpusGroup;
  score: number;
  reason: FuzzyMatchReason;
  matchedText: string;
}

export interface HomeSafeFuzzySearchApi {
  search(
    groups: readonly AppCorpusGroup[],
    query: string,
    options?: FuzzySearchOptions,
  ): FuzzyGroupHit[];
  highlight(text: string, query: string): string;
  reasonLabel(reason: FuzzyMatchReason): string;
  diagnoseEmpty(input: EmptySearchDiagnosisInput): EmptySearchDiagnosis;
}

interface IndexedGroupEntry extends CommunityEntry {
  group: AppCorpusGroup;
}

const indexCache = new WeakMap<
  readonly AppCorpusGroup[],
  FuzzySearchIndex<IndexedGroupEntry>
>();

function getIndex(
  groups: readonly AppCorpusGroup[],
): FuzzySearchIndex<IndexedGroupEntry> {
  const cached = indexCache.get(groups);
  if (cached) return cached;
  const entries: IndexedGroupEntry[] = groups.map((group) => ({
    id: group.key,
    name: group.name,
    city: group.city,
    district: group.district,
    address: group.address,
    aliases: group.aliases,
    members: group.members,
    group,
  }));
  const created = createFuzzySearchIndex(entries);
  indexCache.set(groups, created);
  return created;
}

const REASON_LABELS: Readonly<Record<FuzzyMatchReason, string>> = {
  exact: "",
  alias: "别名匹配",
  similar_char: "近似字匹配",
  contains: "",
  edit_distance_1: "相似名称",
  pinyin_full: "拼音匹配",
  edit_distance_2: "相似名称",
  pinyin_initials: "拼音首字母",
};

declare global {
  interface Window {
    HomeSafeFuzzySearch?: HomeSafeFuzzySearchApi;
  }
}

export function installFuzzySearchService(): void {
  const api: HomeSafeFuzzySearchApi = {
    search(groups, query, options) {
      if (!Array.isArray(groups) || !groups.length) return [];
      const idx = getIndex(groups);
      return idx.search(query, options).map((match) => ({
        group: match.entry.group,
        score: match.score,
        reason: match.reason,
        matchedText: match.matchedText,
      }));
    },
    highlight(text, query) {
      return highlightMatchedText(text, query);
    },
    reasonLabel(reason) {
      return REASON_LABELS[reason] ?? "";
    },
    diagnoseEmpty(input) {
      return diagnoseEmptySearch(input);
    },
  };

  if (typeof window !== "undefined") {
    window.HomeSafeFuzzySearch = api;
  }
}
