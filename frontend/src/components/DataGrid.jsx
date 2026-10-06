import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { SkeletonRow } from './ui.jsx';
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
  const searchId = useId();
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
          <div className="relative flex-1 min-w-[200px]">
            <label htmlFor={searchId} className="sr-only">{searchPlaceholder}</label>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-on-surface-muted" />
            <input
              id={searchId}
              type="text"
              value={search}
              onChange={(e) => {
                onSearchChange(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className="w-full min-h-[44px] pl-9 pr-md py-2 rounded-lg input-flat text-body-sm"
            />
          </div>
        )}

        {filters && (
          <select
            value={filters.value}
            onChange={(e) => {
              filters.onChange(e.target.value);
              setPage(1);
            }}
            className="px-md py-2 rounded-lg input-flat text-body-sm min-h-[44px]"
            aria-label={filters.label}
          >
            {filters.options.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          onClick={() => onExport ? onExport() : downloadCSV(rows, columns, exportFilename)}
          disabled={rows.length === 0}
          className="inline-flex items-center gap-sm px-md py-2 min-h-[44px] rounded-lg text-body-sm font-medium border border-border-subtle text-on-surface hover:bg-surface-hover transition-colors disabled:opacity-40"
        >
          <Download className="w-4 h-4" />
          {onExport ? 'Export all matching records' : serverPagination ? 'Export current page' : 'Export CSV'}
        </button>
      </div>

      {/* Table */}
      <div className="max-h-[70vh] overflow-auto overscroll-contain">
        <table className="w-full text-left">
          <caption className="sr-only">Data results</caption>
          <thead className="sticky top-0 z-10 bg-surface-elevated shadow-[0_1px_0_var(--border-subtle)]">
            <tr className="border-b border-border-subtle">
              {columns.map((c) => (
                <th key={c.key} className="px-md py-sm text-label-sm text-on-surface-variant whitespace-nowrap">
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
                <td colSpan={columns.length} className="px-md py-xl text-center text-body-sm text-on-surface-muted">
                  No matching results.
                </td>
              </tr>
            )}

            {!loading &&
              paged.map((row, i) => (
                <tr key={row.id ?? i} className="border-b border-border-subtle/60 hover:bg-surface-hover transition-colors">
                  {columns.map((c) => (
                    <td key={c.key} className="px-md py-sm text-body-sm text-on-surface whitespace-nowrap">
                      {c.render ? c.render(row) : row[c.key]}
                    </td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>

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
