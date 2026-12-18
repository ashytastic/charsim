-- Fog of war drawn with a freehand lasso stores polygons ({op, pts}) instead of rectangles: allow more room.
alter table public.campaign_maps drop constraint campaign_maps_revealed_check;
alter table public.campaign_maps add constraint campaign_maps_revealed_check
  check (jsonb_typeof(revealed) = 'array' and pg_column_size(revealed) < 1000000);
