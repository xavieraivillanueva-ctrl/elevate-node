export const MAX_MEDIA_BYTES = 20 * 1024 * 1024 // 20 MB

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || /\.(mp4|webm)$/i.test(file.name)
}

export async function compressImageToWebP(file: File, maxDimension = 1600, quality = 0.82): Promise<File> {
  if (file.type === 'image/svg+xml' || file.type === 'image/gif' || isVideoFile(file)) {
    return file
  }

  return new Promise((resolve) => {
    const img = new Image()
    const objectUrl = URL.createObjectURL(file)

    img.onload = () => {
      try {
        let { width, height } = img
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width)
            width = maxDimension
          } else {
            width = Math.round((width * maxDimension) / height)
            height = maxDimension
          }
        }

        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const ctx = canvas.getContext('2d')
        if (!ctx) {
          URL.revokeObjectURL(objectUrl)
          resolve(file)
          return
        }

        ctx.drawImage(img, 0, 0, width, height)
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(objectUrl)
            if (!blob || blob.size >= file.size && file.type === 'image/webp') {
              resolve(file)
              return
            }
            const baseName = file.name.replace(/\.[^/.]+$/, '')
            resolve(new File([blob], `${baseName}.webp`, { type: 'image/webp' }))
          },
          'image/webp',
          quality
        )
      } catch {
        URL.revokeObjectURL(objectUrl)
        resolve(file)
      }
    }

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(file)
    }

    img.src = objectUrl
  })
}
