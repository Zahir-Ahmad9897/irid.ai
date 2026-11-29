import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { SkeletonRow } from './ui.jsx';
import { Button, EmptyState, Field, Select, Table } from './ledger.jsx';
import { toCSV } from '../csv.js';

const PAGE_SIZE = 10;

function downloadCSV(rows, columns, filename) {
  const csv = toCSV(rows, columns);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * @param {{
 *   rows: any[],
 *   columns: {key:string,label:string,render?:(row:any)=>React.ReactNode,csv?:(row:any)=>string}[],
 *   loading?: boolean,
 *   filters?: {key:string,label:string,options:{value:string,label:string}[],value:string,onChange:(v:string)=>void},
 *   searchPlaceholder?: string,
 *   search?: string,
 *   onSearchChange?: (v:string)=>void,
 *   exportFilename?: string,
 * }} props
 */
export default function DataGrid({
  rows,
  columns,
  loading = false,
  filters,
  searchPlaceholder = 'Search…',
  search,
  onSearchChange,
  exportFilename = 'export.csv',
  serverPagination,
  onExport,
  showPagination = true,
}) {
  const [page, setPage] = useState(1);
  const activePage = serverPagination?.page || page;
  const totalPages = serverPagination?.totalPages || Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const totalResults = serverPagination?.total ?? rows.length;
  const paged = useMemo(
    () => !showPagination || serverPagination ? rows : rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [rows, page, serverPagination, showPagination]
  );

  const goToPage = (nextPage) => {
    const bounded = Math.min(Math.max(1, nextPage), totalPages);
    if (serverPagination) serverPagination.onPageChange(bounded);
    else setPage(bounded);
  };
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

  return (
    <div className="flat-card overflow-hidden" aria-busy={loading}>
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-sm p-md border-b border-border-subtle">
        {onSearchChange && (
          <Field
            label={searchPlaceholder}
            hideLabel
            value={search}
            onChange={(e) => {
              onSearchChange(e.target.value);
              setPage(1);
            }}
            placeholder={searchPlaceholder}
            className="flex-1 min-w-[min(100%,200px)]"
          />
        )}

        {filters && (
          <Select
            label={filters.label}
            hideLabel
            value={filters.value}
            onChange={(e) => {
              filters.onChange(e.target.value);
              setPage(1);
            }}
            className="max-w-full"
          >
            {filters.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        )}

        <Button
          variant="secondary"
          onClick={() => onExport ? onExport() : downloadCSV(rows, columns, exportFilename)}
          disabled={rows.length === 0}
        >
          <Download aria-hidden="true" />
          {onExport ? 'Export all matching records' : serverPagination ? 'Export current page' : 'Export CSV'}
        </Button>
      </div>

      {/* Table */}
      <Table caption="Data results" hideCaption className="max-h-[70vh] ledger-stack">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {loading &&
            Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} cols={columns.length} />)}

          {!loading && paged.length === 0 && (
            <tr>
              <td colSpan={columns.length}>
                <EmptyState title="No matching results." />
              </td>
            </tr>
          )}

          {!loading &&
            paged.map((row, i) => (
              <tr key={row.id ?? i}>
                {columns.map((c) => (
                  <td key={c.key} data-label={c.label}>
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </Table>

      {/* Pagination — large tap targets per Fitts's Law */}
      {showPagination && !loading && rows.length > 0 && (
        <div className="flex flex-col gap-sm border-t border-border-subtle px-md py-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="text-caption text-on-surface-muted">
            Page {activePage} of {totalPages} &middot; {totalResults} total results
          </p>
          <div className="flex items-center gap-xs">
            <button
              type="button"
              onClick={() => goToPage(activePage - 1)}
              disabled={activePage === 1}
              className="p-2 min-w-[44px] min-h-[44px] rounded-lg border border-border-subtle text-on-surface-variant hover:bg-surface-hover disabled:opacity-30 transition-colors"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4 mx-auto" />
            </button>
            <button
              type="button"
              onClick={() => goToPage(activePage + 1)}
              disabled={activePage === totalPages}
              className="p-2 min-w-[44px] min-h-[44px] rounded-lg border border-border-subtle text-on-surface-variant hover:bg-surface-hover disabled:opacity-30 transition-colors"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4 mx-auto" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
