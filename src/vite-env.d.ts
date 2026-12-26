interface ImportMetaEnv {
  readonly VITE_GEOAPIFY_KEY?: string;
  readonly VITE_SATELLITE_DETAIL_TILES?: string;
  readonly VITE_SATELLITE_DETAIL_ATTRIBUTION?: string;
  readonly VITE_SATELLITE_DETAIL_MAXZOOM?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
