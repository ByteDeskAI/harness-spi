// Only reconcile maturity for official core revisions. A deployment cannot
// undo a registry lifecycle decision or change a third-party publisher's status.
export const seedRevisionSql = `
  INSERT INTO contract_revisions
    (contract_id, version, r2_contract_key, contract_sha256, publisher, trust, status, published_at)
  VALUES (?, ?, ?, ?, 'open-harness-spi', 'official', ?, ?)
  ON CONFLICT(contract_id, version) DO UPDATE SET
    r2_contract_key = excluded.r2_contract_key,
    contract_sha256 = excluded.contract_sha256,
    status = CASE
      WHEN contract_revisions.publisher = excluded.publisher
       AND contract_revisions.trust = 'official'
       AND contract_revisions.status IN ('stable', 'experimental')
      THEN excluded.status
      ELSE contract_revisions.status
    END`;

interface CoreRevision {
  readonly itemId: string;
  readonly status?: string;
}

type RevisionBindings = readonly [
  id: string, version: string, key: string, hash: string, status: string, publishedAt: string,
];

export function revisionBindings(
  item: CoreRevision, version: string, key: string, hash: string, publishedAt: string,
): RevisionBindings {
  return [item.itemId, version, key, hash, item.status || 'stable', publishedAt];
}
