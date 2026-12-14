-- Where a scene was created: the web editor, the Figma plugin, the bulk-create
-- API or the build-time upload script. Kept as its own column (not inside
-- scene_data) so editing a scene in the web editor, which replaces scene_data,
-- can't drop it.

alter table public.scenes
  add column if not exists source text not null default 'web';

alter table public.scenes
  drop constraint if exists scenes_source_check;
alter table public.scenes
  add constraint scenes_source_check
  check (source in ('web', 'figma-plugin', 'bulk-api', 'build-script'));

-- Backfill scenes the plugin already tagged inside scene_data.
update public.scenes
  set source = 'figma-plugin'
  where scene_data->>'createdWith' = 'figma-plugin'
    and source = 'web';

create index if not exists scenes_source_idx on public.scenes (source);
