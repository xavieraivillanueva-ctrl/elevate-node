import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { MAX_MEDIA_BYTES, compressImageToWebP, isVideoFile } from '../lib/mediaUtils'
import type { MediaType } from '../types'

export type MediaFolder = 'banners' | 'avatars' | 'services' | 'promotions'

export interface UploadedMediaResult {
  url: string
  mediaType: MediaType
}

export function useStorageUpload() {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const uploadRichMedia = async (
    file: File,
    folder: MediaFolder = 'avatars'
  ): Promise<UploadedMediaResult | null> => {
    setUploading(true)
    setError(null)

    try {
      if (file.size > MAX_MEDIA_BYTES) {
        throw new Error('El archivo excede el límite máximo de 20 MB.')
      }

      const isVideo = isVideoFile(file)
      if (isVideo && !['video/mp4', 'video/webm'].includes(file.type) && !/\.(mp4|webm)$/i.test(file.name)) {
        throw new Error('Solo se admiten videos en formato MP4 o WebM.')
      }

      const preparedFile = isVideo ? file : await compressImageToWebP(file)
      const fileExt = isVideo
        ? (file.name.split('.').pop()?.toLowerCase() || 'mp4')
        : (preparedFile.type === 'image/webp' ? 'webp' : (preparedFile.name.split('.').pop()?.toLowerCase() || 'png'))

      const fileName = `${folder}/${Date.now()}-${Math.random().toString(36).substring(2, 9)}.${fileExt}`

      const { data, error: uploadError } = await supabase.storage
        .from('elevate-media')
        .upload(fileName, preparedFile, {
          cacheControl: '3600',
          upsert: false,
          contentType: preparedFile.type || (isVideo ? 'video/mp4' : 'image/webp'),
        })

      if (uploadError) throw uploadError

      const { data: publicData } = supabase.storage
        .from('elevate-media')
        .getPublicUrl(data.path)

      return {
        url: publicData.publicUrl,
        mediaType: isVideo ? 'video' : 'image',
      }
    } catch (err: any) {
      setError(err?.message || 'Error al subir archivo multimedia')
      return null
    } finally {
      setUploading(false)
    }
  }

  const uploadMedia = async (file: File, folder: MediaFolder = 'avatars'): Promise<string | null> => {
    const res = await uploadRichMedia(file, folder)
    return res ? res.url : null
  }

  return {
    uploadMedia,
    uploadRichMedia,
    uploading,
    error,
  }
}
