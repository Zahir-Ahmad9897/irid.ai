import React from "react";

const inputClass = "input-flat min-h-[44px] w-full rounded-lg px-sm";

/**
 * Editable rows instead of "a | b | c" text. Every cell has an accessible
 * label ("PLO row 2 Description"). Column types: text, number, select
 * (options: [{value,label}] or (row) => options), checks (multi-select) and
 * weighted (tick an option, then choose its weight; value { option: weight }).
 */
export default function RowEditor({ label, columns, rows, onChange, newRow, addLabel = "Add row", hint, disabled = false }) {
  const update = (index, key, value) => onChange(rows.map((row, n) => (n === index ? { ...row, [key]: value } : row)));
  const remove = (index) => onChange(rows.filter((_, n) => n !== index));
  return (
    <fieldset className="space-y-sm" disabled={disabled}>
      <legend className="text-body-sm font-semibold text-on-surface">{label}</legend>
      {hint && <p className="text-caption text-on-surface-muted">{hint}</p>}
      {!rows.length && <p className="text-body-sm text-on-surface-muted">No rows yet.</p>}
      {rows.map((row, index) => (
        <div key={index} className="grid items-end gap-sm rounded-lg border border-border-subtle p-sm sm:grid-cols-2 lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))_auto]" style={{ "--cols": columns.length }}>
          {columns.map((column) => {
            const id = `${label} row ${index + 1} ${column.label}`;
            const options = typeof column.options === "function" ? column.options(row) : column.options || [];
            if (column.type === "weighted") return (
              <div key={column.key} role="group" aria-label={id} className="text-body-sm">
                <span className="block font-semibold">{column.label}</span>
                {!options.length && <span className="text-on-surface-muted">{column.empty || "Nothing to choose yet."}</span>}
                {options.map((option) => {
                  const value = row[column.key]?.[option.value] || "";
                  const set = (next) => { const map = { ...(row[column.key] || {}) }; if (next) map[option.value] = next; else delete map[option.value]; update(index, column.key, map); };
                  return (
                    <span key={option.value} className="flex flex-wrap items-center gap-xs">
                      <label className="inline-flex min-h-[44px] items-center gap-xs">
                        <input type="checkbox" checked={Boolean(value)} onChange={(e) => set(e.target.checked ? column.defaultWeight || "3" : "")} />
                        {option.label}
                      </label>
                      {value && (
                        <select aria-label={`${id} ${option.value} strength`} className="input-flat min-h-[44px] rounded-lg px-xs" value={value} onChange={(e) => set(e.target.value)}>
                          {(column.weights || []).map((weight) => <option key={weight.value} value={weight.value}>{weight.label}</option>)}
                        </select>
                      )}
                    </span>
                  );
                })}
              </div>
            );
            if (column.type === "checks") return (
              <div key={column.key} role="group" aria-label={id} className="text-body-sm">
                <span className="block font-semibold">{column.label}</span>
                {!options.length && <span className="text-on-surface-muted">{column.empty || "Nothing to choose yet."}</span>}
                <span className="flex flex-wrap gap-x-md">
                  {options.map((option) => (
                    <label key={option.value} className="inline-flex min-h-[44px] items-center gap-xs">
                      <input type="checkbox" checked={(row[column.key] || []).includes(option.value)}
                        onChange={(e) => update(index, column.key, e.target.checked ? [...(row[column.key] || []), option.value] : (row[column.key] || []).filter((value) => value !== option.value))} />
                      {option.label}
                    </label>
                  ))}
                </span>
              </div>
            );
            return (
              <label key={column.key} className="block text-body-sm">
                <span className="font-semibold">{column.label}</span>
                {column.type === "select"
                  ? <select aria-label={id} className={inputClass} value={row[column.key] ?? ""} onChange={(e) => update(index, column.key, e.target.value)}>
                      {column.placeholder !== undefined && <option value="">{column.placeholder}</option>}
                      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  : <input aria-label={id} className={inputClass} type={column.type === "number" ? "number" : "text"} min={column.min} max={column.max} step={column.step}
                      placeholder={column.placeholder} value={row[column.key] ?? ""} onChange={(e) => update(index, column.key, e.target.value)} />}
              </label>
            );
          })}
          <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" aria-label={`Remove ${label} row ${index + 1}`} onClick={() => remove(index)}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn-secondary min-h-[44px] rounded-md px-md" onClick={() => onChange([...rows, newRow(rows)])}>{addLabel}</button>
    </fieldset>
  );
}
