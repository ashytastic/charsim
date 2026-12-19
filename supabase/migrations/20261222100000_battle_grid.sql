-- Battle grid on a campaign map (AI DM milestone step 1). Schema only, no book text.
-- grid: { cols, rows, x0, y0, cell (image px per 5-ft square), terrain (one code per square, row by row; codes in
--   packages/engine/src/grid.ts) }; null = a plain map without a grid.
-- tokens: creatures placed on the grid, [{ uid, name, x, y, size, side, … }], written by the DM, seen by members when shared.
alter table public.campaign_maps
  add column grid jsonb check (grid is null or (jsonb_typeof(grid) = 'object' and pg_column_size(grid) < 200000)),
  add column tokens jsonb not null default '[]' check (jsonb_typeof(tokens) = 'array' and pg_column_size(tokens) < 200000);
grant insert (grid, tokens), update (grid, tokens) on public.campaign_maps to authenticated;
