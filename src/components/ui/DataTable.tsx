import type { ReactNode } from 'react';
import { ERP_TABLE_HEAD_ROW_CLASS } from '../../theme/tokens';
import { TablePagination, type TablePaginationProps } from './TablePagination';

export interface DataTableColumn {
  key: string;
  label: ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

export interface DataTableProps {
  /** Column definitions when using the structured header mode. */
  columns?: readonly DataTableColumn[];
  /** Custom <thead> row content when declarative headers are preferred. */
  head?: ReactNode;
  /** Column count for skeleton and empty-state colSpan when using `head`. */
  colCount?: number;
  children: ReactNode;
  /** Minimum table width class (e.g. 'min-w-[820px]') to preserve horizontal scrolling on narrow screens. */
  minWidthClass?: string;
  /** Optional scroll container classes (e.g. 'max-h-[460px] overflow-y-auto'). */
  scrollClassName?: string;
  /** Alias for `scrollClassName` for scrollable tall tables. */
  maxHeightClass?: string;
  /** Render non-blocking skeleton rows when cold-loading initial data. */
  isLoading?: boolean;
  skeletonRows?: number;
  /** Rendered when not loading and `isEmpty` is true. */
  isEmpty?: boolean;
  emptyMessage?: ReactNode;
  /** Optional sticky table header for tall scrollable tables. */
  stickyHeader?: boolean;
  /** Optional integrated pagination footer. */
  pagination?: TablePaginationProps;
  className?: string;
}

const ALIGN_CLASS: Record<NonNullable<DataTableColumn['align']>, string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

/**
 * Centralized ERP table shell guaranteeing consistent horizontal scrollbars,
 * light-mode preservation, dark-mode contrast/zebra striping, non-blocking loading
 * skeletons, empty state rows, and integrated pagination across all console tables.
 */
export function DataTable({
  columns,
  head,
  colCount,
  children,
  minWidthClass = 'min-w-full',
  scrollClassName = '',
  maxHeightClass = '',
  isLoading = false,
  skeletonRows = 5,
  isEmpty = false,
  emptyMessage,
  stickyHeader = false,
  pagination,
  className = '',
}: DataTableProps) {
  const resolvedColCount = colCount ?? columns?.length ?? 1;
  const combinedScrollClass = [scrollClassName, maxHeightClass].filter(Boolean).join(' ');

  return (
    <div className={className}>
      <div className={`erp-table-scroll ${combinedScrollClass}`}>
        <table className={`w-full ${minWidthClass} text-left border-collapse text-xs`}>
          <thead
            className={
              stickyHeader
                ? `sticky top-0 z-10 ${head ? ERP_TABLE_HEAD_ROW_CLASS : ''}`
                : undefined
            }
          >
            {columns ? (
              <tr className={ERP_TABLE_HEAD_ROW_CLASS}>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className={`px-4 py-2.5 ${ALIGN_CLASS[col.align ?? 'left']} ${col.className ?? ''}`}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            ) : (
              head
            )}
          </thead>
          <tbody className="divide-y divide-hairline">
            {isLoading ? (
              Array.from({ length: skeletonRows }, (_row, rowIdx) => (
                <tr key={`skeleton-${rowIdx}`} className="erp-row-base" aria-hidden="true">
                  {Array.from({ length: resolvedColCount }, (_col, colIdx) => (
                    <td key={`sk-${rowIdx}-${colIdx}`} className="px-4 py-3">
                      <div
                        className={`h-3.5 rounded bg-slate-200/80 dark:bg-[#1b3450] animate-pulse ${
                          colIdx === 0
                            ? 'w-28'
                            : colIdx === resolvedColCount - 1
                              ? 'w-14 ml-auto'
                              : 'w-20'
                        }`}
                      />
                    </td>
                  ))}
                </tr>
              ))
            ) : isEmpty ? (
              <tr>
                <td
                  colSpan={resolvedColCount}
                  className="px-4 py-8 text-center text-slate-500 text-xs"
                >
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              children
            )}
          </tbody>
        </table>
      </div>
      {pagination && <TablePagination {...pagination} />}
    </div>
  );
}
