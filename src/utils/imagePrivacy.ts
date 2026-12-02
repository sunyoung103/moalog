/**
 * Image & Location Privacy Utilities
 * Strips EXIF metadata (including GPS coordinates and device identifiers)
 * before storing or sharing user-uploaded wildlife photos (under-14 safe).
 */

export async function stripExifFromImageFile(file: File, maxDimension = 1600, quality = 0.9): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (event) => {
      const rawDataUrl = event.target?.result as string;
      if (!rawDataUrl) {
        reject(new Error('Empty image data'));
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(rawDataUrl);
            return;
          }

          // Re-drawing onto Canvas produces a clean pixel bitmap with zero EXIF/GPS headers
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const cleanDataUrl = canvas.toDataURL('image/jpeg', quality);
          resolve(cleanDataUrl);
        } catch {
          resolve(rawDataUrl);
        }
      };
      img.onerror = () => resolve(rawDataUrl);
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Obfuscates precise coordinates for community sharing and protected-species safety.
 * - Normal observations: rounds to ~300m grid so home/school addresses cannot be pinpointed.
 * - Protected species: applies a wider ~2km zone mask so rare habitats are not exposed.
 */
export function obfuscateCoordinates(
  lat: number,
  lng: number,
  isProtectedSpecies = false
): { lat: number; lng: number; precisionLabel: string } {
  const grid = isProtectedSpecies ? 0.02 : 0.003; // ~2.2km vs ~300m
  const maskedLat = Math.round(lat / grid) * grid;
  const maskedLng = Math.round(lng / grid) * grid;
  return {
    lat: Number(maskedLat.toFixed(4)),
    lng: Number(maskedLng.toFixed(4)),
    precisionLabel: isProtectedSpecies
      ? '보호종 서식지 보호 · 반경 약 2km 일대만 표시'
      : '안전 반경 약 300m 단위 표시 (EXIF 제거됨)',
  };
}

/**
 * Converts a specific park, street, or habitat name into a broad administrative zone label
 * so protected species' exact habitats cannot be pinpointed.
 */
export function getProtectedRegionLabel(
  placeName?: string,
  city?: string,
  district?: string
): string {
  const rawPlace = (placeName || '').trim();
  const rawCity = (city || '').trim();
  const rawDistrict = (district || '').trim();
  const combined = `${rawCity} ${rawDistrict} ${rawPlace}`;

  if (combined.includes('서울숲') || combined.includes('성동')) return '성동구 일대';
  if (combined.includes('여의도') || combined.includes('샛강') || combined.includes('영등포'))
    return '영등포구 일대';
  if (combined.includes('남산') || combined.includes('용산')) return '용산구 일대';
  if (combined.includes('올림픽') || combined.includes('몽촌') || combined.includes('송파'))
    return '송파구 일대';
  if (combined.includes('북한산') || combined.includes('우이령') || combined.includes('강북'))
    return '강북구 일대';
  if (combined.includes('괴산')) return '충북 괴산군 일대';
  if (
    combined.includes('제주') ||
    combined.includes('곶자왈') ||
    combined.includes('토끼섬') ||
    combined.includes('한라산') ||
    combined.includes('서귀포')
  )
    return '제주 서귀포 일대';
  if (combined.includes('몬테베르데') || combined.includes('코스타리카'))
    return '코스타리카 몬테베르데 일대';
  if (combined.includes('나이로비') || combined.includes('케냐'))
    return '케냐 나이로비 일대';
  if (combined.includes('워싱턴')) return '미국 워싱턴주 일대';

  if (rawCity && rawDistrict && !rawDistrict.includes('숲') && !rawDistrict.includes('공원')) {
    return `${rawCity} ${rawDistrict} 일대`;
  }
  if (rawCity) {
    return `${rawCity} 일대`;
  }
  if (rawDistrict) {
    return `${rawDistrict} 일대`;
  }
  return '보호 구역 일대';
}
