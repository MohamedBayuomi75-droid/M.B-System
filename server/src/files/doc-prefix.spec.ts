import { COLLECTIONS_MAP } from '../data/collections-map.generated';
import { CLIENT_DOC_OWNERS } from './attachments.service';
import { documentPrefix, formatDocNo, knownPrefix } from './doc-prefix';

describe('document prefixes', () => {
  it('every collection that can own a file has a section', () => {
    const owners = [
      ...Object.entries(COLLECTIONS_MAP).filter(([, k]) => k === 'collection').map(([c]) => c).filter((c) => c !== 'attachments' && c !== 'archiveTrash'),
      ...Object.keys(CLIENT_DOC_OWNERS), 'gl-journals', 'project-steps', 'stock.adjustments', 'safety.items',
    ];
    expect(owners.filter((c) => !knownPrefix(c))).toEqual([]);
  });
  it('maps the sections and formats the number', () => {
    expect(['ledger.invoices', 'warehouses.archiveFolders', 'safety.items', 'equipment', 'client-contracts', 'company.archiveFolders'].map(documentPrefix))
      .toEqual(['SUP', 'SUP', 'HSE', 'EQP', 'CLI', 'CO']);
    expect(formatDocNo('SUP', '2027', 125)).toBe('SUP-2027-000125');
  });
});
