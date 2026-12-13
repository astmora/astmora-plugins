export interface AssetGroupSummary {
  id: string;
  name: string;
  color?: string;
  topology?: string;
  asset_ids?: string[];
  asset_count?: number;
}

export function isUserGroup(grp: { name?: string | null } | null | undefined): boolean {
  return Boolean(grp?.name && grp.name !== 'personal-mesh');
}

export function assetBelongsToGroup(
  asset: { groups?: string[] | null; id?: string },
  grp: AssetGroupSummary,
): boolean {
  if (Array.isArray(grp.asset_ids) && asset.id && grp.asset_ids.includes(asset.id)) return true;
  return Array.isArray(asset.groups) && asset.groups.includes(grp.name);
}

export function isAssetInDefaultGroup(
  asset: { groups?: string[] | null },
  _groups?: AssetGroupSummary[],
): boolean {
  return !asset.groups || asset.groups.length === 0;
}

export function getGroupColorStyle(_color?: string, _topology?: string) {
  return {
    dot: 'bg-primary',
    badge: 'bg-primary/10 text-primary border-primary/25',
  };
}
