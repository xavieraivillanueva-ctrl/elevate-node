-- ==============================================================================
-- ORDEN C3.4 — GALERÍA MULTIMODELO POR SERVICIO (CARRUSEL Y CUADRÍCULA VISUAL)
-- ==============================================================================

ALTER TABLE public.services
    ADD COLUMN IF NOT EXISTS gallery_urls JSONB NOT NULL DEFAULT '[]'::jsonb;

UPDATE public.services
SET gallery_urls = jsonb_build_array(
    jsonb_build_object('url', media_url, 'mediaType', COALESCE(media_type, 'image'))
)
WHERE media_url IS NOT NULL
  AND trim(media_url) <> ''
  AND (gallery_urls IS NULL OR jsonb_array_length(gallery_urls) = 0);
