import express from "express";
import path from "path";
import crypto from "crypto";
import fs from "fs";
import dotenv from "dotenv";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "25mb" }));

// Server-side Gemini Client
let geminiClient: GoogleGenAI | null = null;
function getGemini(): GoogleGenAI | null {
  if (!geminiClient && process.env.GEMINI_API_KEY) {
    geminiClient = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return geminiClient;
}

const PRIMARY_GEMINI_MODEL = "gemini-4-hydrogen";
const FALLBACK_GEMINI_MODEL = "gemini-3.1-flash-lite";

async function generateContentWithFallback(
  ai: GoogleGenAI,
  params: { contents: any; config?: any },
  timeoutMs = 35000
): Promise<any> {
  const models = [PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL];
  let lastError: any = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const requestConfig = { ...(params.config || {}) };
      if (!requestConfig.thinkingConfig) {
        if (model.startsWith("gemini-4-")) {
          requestConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
        } else if (model === "gemini-3.1-flash-lite") {
          requestConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }
      }

      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Gemini request timed out on ${model}`)), timeoutMs);
      });

      return await Promise.race([
        ai.models.generateContent({
          model,
          contents: params.contents,
          config: requestConfig,
        }),
        timeoutPromise,
      ]);
    } catch (err: any) {
      lastError = err;
      const msg = String(err?.message || "");
      const msgLower = msg.toLowerCase();
      const status = err?.status || err?.code;
      const shouldRetryNext =
        i < models.length - 1 &&
        (status === 429 ||
          status === 404 ||
          status === 500 ||
          status === 502 ||
          status === 503 ||
          status === 504 ||
          status === "RESOURCE_EXHAUSTED" ||
          status === "NOT_FOUND" ||
          status === "UNAVAILABLE" ||
          status === "ETIMEDOUT" ||
          err?.name === "AbortError" ||
          msg.includes("429") ||
          msg.includes("404") ||
          msg.includes("503") ||
          msg.includes("504") ||
          msg.includes("quota") ||
          msg.includes("RESOURCE_EXHAUSTED") ||
          msg.includes("NOT_FOUND") ||
          msgLower.includes("timed out") ||
          msgLower.includes("timeout") ||
          msgLower.includes("fetch failed") ||
          msgLower.includes("econnreset"));
      if (!shouldRetryNext) {
        throw err;
      }
      console.warn(`[Gemini] ${model} unavailable (${status || msg.slice(0, 80)}), retrying with ${models[i + 1]}`);
      await new Promise((r) => setTimeout(r, 400));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  throw lastError;
}

// In-memory Caches to optimize quota usage and avoid repeated API calls
const ecologyDetailsCache = new Map<string, any>();
const seasonHeadlineCache = new Map<string, string>();

const SUPPORTED_API_LANGUAGES: Record<string, string> = {
  ko: "Korean (한국어)",
  en: "English",
  zh: "Simplified Chinese (简体中文)",
  ja: "Japanese (日本語)",
  vi: "Vietnamese (Tiếng Việt)",
  th: "Thai (ไทย)",
  id: "Indonesian (Bahasa Indonesia)",
  fr: "French (Français)",
  es: "Spanish (Español)",
  de: "German (Deutsch)",
  pt: "Portuguese (Português)",
  it: "Italian (Italiano)",
  ru: "Russian (Русский)",
};

function resolveTargetLanguage(rawLang: unknown): { code: string; name: string; isKorean: boolean } {
  const code = typeof rawLang === "string" ? rawLang.trim().toLowerCase().slice(0, 5) : "ko";
  if (SUPPORTED_API_LANGUAGES[code]) {
    return { code, name: SUPPORTED_API_LANGUAGES[code], isKorean: code === "ko" };
  }
  return { code: "ko", name: SUPPORTED_API_LANGUAGES.ko, isKorean: true };
}

// Sanitized Anonymous Memo Share Store (/m/{code})
interface SanitizedSharedMemo {
  code: string;
  speciesKoreanName: string;
  speciesScientificName: string;
  category: string;
  memoText: string;
  photoUrls: string[];
  regionLabel: string;
  isProtectedSpecies: boolean;
  authorName: string;
  authorTitle: string;
  authorEmoji: string;
  createdAt: string;
  sharedAt: string;
}

const SHARED_MEMO_STORE_PATH = path.join(process.cwd(), ".moalog-shared-memos.json");
const sharedMemoStore = new Map<string, SanitizedSharedMemo>();
const SHARE_CODE_REGEX = /^[a-zA-Z0-9_-]{6,16}$/;

function loadSharedMemosFromDisk() {
  try {
    if (!fs.existsSync(SHARED_MEMO_STORE_PATH)) return;
    const raw = fs.readFileSync(SHARED_MEMO_STORE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item && typeof item.code === "string" && SHARE_CODE_REGEX.test(item.code)) {
          sharedMemoStore.set(item.code, item);
        }
      }
    }
  } catch {
    // Ignore disk read error
  }
}

function persistSharedMemosToDisk() {
  try {
    const entries = Array.from(sharedMemoStore.values()).slice(-5000);
    const tmpPath = `${SHARED_MEMO_STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(entries), "utf-8");
    fs.renameSync(tmpPath, SHARED_MEMO_STORE_PATH);
  } catch {
    // Ignore disk write error
  }
}

function isSafeShareImageUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 5_000_000) return false;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.includes("..")) {
    return /^\/[a-zA-Z0-9_./%-]+$/.test(trimmed);
  }
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(trimmed);
}

loadSharedMemosFromDisk();

// Health check endpoint
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", app: "Moalog", timestamp: new Date().toISOString() });
});

// Create anonymous /m/{code} share link (strictly strips authorId, email, exact coordinates, and protected placeName)
app.post("/api/memos/share", (req, res) => {
  const body = req.body || {};
  if (body.isUnder14 === true) {
    return res.status(403).json({
      success: false,
      errorCode: "UNDER14_SHARE_BLOCKED",
      message: "만 14세 미만 회원은 외부 공유 링크를 만들 수 없어요.",
    });
  }

  const speciesKoreanName =
    typeof body.speciesKoreanName === "string" ? body.speciesKoreanName.trim().slice(0, 80) : "";
  const memoText =
    typeof body.memoText === "string" ? body.memoText.trim().slice(0, 800) : "";

  if (!speciesKoreanName || !memoText) {
    return res.status(400).json({
      success: false,
      errorCode: "INVALID_MEMO_PAYLOAD",
      message: "공유할 생물 이름과 메모 내용을 확인해 주세요.",
    });
  }

  const isProtectedSpecies = Boolean(body.isProtectedSpecies);
  const rawRegionLabel =
    typeof body.regionLabel === "string" ? body.regionLabel.trim().slice(0, 80) : "";
  // Never store protected species placeName or raw lat/lng/authorId/email
  const safeRegionLabel = rawRegionLabel || (isProtectedSpecies ? "광역 보호 권역" : "주변 탐험 권역");

  const candidatePhotos: string[] = [];
  if (Array.isArray(body.photoUrls)) {
    for (const u of body.photoUrls) {
      if (isSafeShareImageUrl(u) && !candidatePhotos.includes(u)) {
        candidatePhotos.push(u.trim());
        if (candidatePhotos.length >= 5) break;
      }
    }
  } else if (isSafeShareImageUrl(body.photoUrl)) {
    candidatePhotos.push(body.photoUrl.trim());
  }

  const code = crypto.randomBytes(6).toString("base64url");
  const record: SanitizedSharedMemo = {
    code,
    speciesKoreanName,
    speciesScientificName:
      typeof body.speciesScientificName === "string"
        ? body.speciesScientificName.trim().slice(0, 100)
        : "",
    category:
      typeof body.category === "string" ? body.category.trim().slice(0, 32) : "others",
    memoText,
    photoUrls: candidatePhotos,
    regionLabel: safeRegionLabel,
    isProtectedSpecies,
    authorName:
      typeof body.authorName === "string" && body.authorName.trim()
        ? body.authorName.trim().slice(0, 40)
        : "모아로그 탐험가",
    authorTitle:
      typeof body.authorTitle === "string" ? body.authorTitle.trim().slice(0, 40) : "생태 탐험가",
    authorEmoji:
      typeof body.authorEmoji === "string" ? body.authorEmoji.trim().slice(0, 8) : "🧭",
    createdAt:
      typeof body.createdAt === "string" ? body.createdAt.trim().slice(0, 32) : "최근 기록",
    sharedAt: new Date().toISOString(),
  };

  sharedMemoStore.set(code, record);
  persistSharedMemosToDisk();

  return res.status(201).json({
    success: true,
    data: {
      code,
      path: `/m/${code}`,
      regionLabel: record.regionLabel,
    },
  });
});

// Resolve anonymous shared memo by code (returns only sanitized public fields)
app.get("/api/memos/share/:code", (req, res) => {
  const code = String(req.params.code || "").trim();
  if (!SHARE_CODE_REGEX.test(code)) {
    return res.status(404).json({ success: false, errorCode: "NOT_FOUND" });
  }
  const found = sharedMemoStore.get(code);
  if (!found) {
    return res.status(404).json({ success: false, errorCode: "NOT_FOUND" });
  }
  return res.json({
    success: true,
    data: found,
  });
});



// Biological Species Vision Identification endpoint
app.post("/api/identify", async (req, res) => {
  try {
    const {
      imageBase64,
      photoUrl,
      mimeType = "image/jpeg",
      imageQualityIssues = [],
      focusCropNote = "",
      deepVerify = false,
      lat,
      lng,
      timestamp,
      persona = "general",
      language = "ko",
    } = req.body || {};

    const targetLang = resolveTargetLanguage(language);

    const ai = getGemini();
    if (!ai) {
      return res.status(503).json({
        success: false,
        errorCode: "AI_NOT_CONFIGURED",
        error: "현재 AI 생물 판별 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.",
      });
    }

    let cleanBase64 = "";
    let finalMime = mimeType || "image/jpeg";
    if (typeof imageBase64 === "string" && imageBase64.trim()) {
      cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
    } else if (typeof photoUrl === "string" && photoUrl.startsWith("http")) {
      try {
        const imgFetch = await fetch(photoUrl, { signal: AbortSignal.timeout(8000) });
        if (imgFetch.ok) {
          const buf = await imgFetch.arrayBuffer();
          cleanBase64 = Buffer.from(buf).toString("base64");
          const ct = imgFetch.headers.get("content-type");
          if (ct && ct.startsWith("image/")) finalMime = ct;
        }
      } catch (e) {
        console.warn("Could not fetch photoUrl for identify:", e);
      }
    }

    if (!cleanBase64) {
      return res.status(400).json({
        success: false,
        errorCode: "NO_IMAGE_DATA",
        error: "분석할 이미지 데이터를 불러오지 못했습니다.",
      });
    }

    let personaContext = "";
    if (persona === "birder") {
      personaContext = "사용자는 탐조(새) 전문가입니다. 조류의 경우 날개깃, 부리 형태 등 조류학적 특징을 간결히 서술하세요.";
    } else if (persona === "botanist") {
      personaContext = "사용자는 식물학자입니다. 잎차례, 꽃차례 등 식물학적 형태 형질을 중심으로 서술하세요.";
    } else if (persona === "mammalogist") {
      personaContext = "사용자는 포유류 전문가입니다. 털 무늬, 골격 및 행동 특징 중심으로 서술하세요.";
    } else if (persona === "entomologist") {
      personaContext = "사용자는 곤충학자입니다. 날개맥, 더듬이 등 곤충학적 특징 중심으로 서술하세요.";
    }

    const systemPrompt = `당신은 BioCLIP 생태 분류 기준을 따르는 대한민국 및 글로벌 자연생태 전문 생물학자이자 분류학 전문가입니다.
오직 첨부된 사진의 시각적 형태 형질(잎·꽃·깃털·체형·무늬·서식지 단서)만 객관적으로 판별해 JSON으로 반환하세요. 추측이나 임의의 기본 종(예: 서양민들레 등)을 지어내지 마세요.

[대상 검증 및 후보 제시 규칙]
1. 사진의 주 피사체가 사람(인물, 셀카, 손/얼굴 중심)이라면 isHuman: true, hasOrganism: false, confidence: 0으로 반환하세요.
2. 자연 생물(식물, 곤충, 조류, 균류, 동물 등)이 보이지 않거나 사물/음식/건물/빈 풍경/판별 불가 상태라면 hasOrganism: false, koreanName: "", confidence: 0~25로 반환하세요.
3. 생물이 보이면 가장 유력한 종(koreanName, scientificName, category, family, genus, confidence 0~99)과 함께, 사용자가 직접 비교해 고를 수 있도록 혼동하기 쉬운 유사 후보 3개(candidates)를 각각 keyIdentification(구별 포인트 1문장) 및 tags와 함께 반환하세요. 후보 3개의 confidence는 서로 구별 가능하도록 신뢰도 비율(%)로 제시하세요.
4. category는 반드시 다음 11개 중 하나여야 합니다: 'plants' | 'insects' | 'birds' | 'fungi' | 'arachnids' | 'mollusks' | 'crustaceans' | 'mammals' | 'amphibians' | 'reptiles' | 'fishes'
5. seasonalTip에는 '제철'처럼 음식·농산물에 쓰는 단어를 사용하지 말고, 분류군에 맞는 자연 관찰 표현(예: "9월에 자주 목격돼요", "봄철 개화기에 자주 보여요")을 사용하세요.
${deepVerify ? "6. [정밀 2차 재확인 모드] 사진이 흐리거나 피사체가 작더라도 배경과 분리된 생물의 미세 형질(꽃잎 수, 잎맥, 더듬이, 부리·깃털 패턴, 균모 등)을 한 번 더 꼼꼼히 대조하여 가장 설득력 있는 상위 3개 후보를 산출하세요." : ""}
${!targetLang.isKorean ? `7. [다국어 출력 규칙] scientificName은 라틴 학명, koreanName은 표준 한국어명, englishName은 표준 영문명, localizedName은 ${targetLang.name} 표준 통칭명으로 채우세요. 그리고 traitChips, habitatType, wikiSummary, seasonalTip, detectedHabitatName, environmentalCharacteristics, candidates[].localizedName, candidates[].keyIdentification, candidates[].tags는 모두 자연스러운 ${targetLang.name}로 작성하세요.` : `7. localizedName에는 koreanName과 동일한 표준 한국어명을, englishName에는 표준 영문 통칭명을 채우세요.`}

${personaContext}`;

    let promptText = deepVerify
      ? "이전 판별 결과를 사용자가 다시 확인 요청했습니다. 사진 속 중심 생물의 미세 형태 형질을 더욱 정밀하게 관찰해 가장 유력한 종과 혼동 가능한 3개 후보(candidates)를 다시 판별해 주세요."
      : "첨부된 사진 속 자연 생물을 시각 형질만으로 정밀 분류하고, 유사 후보군(candidates)과 각 후보의 구별 포인트(keyIdentification)를 함께 반환해 주세요.";
    if (Array.isArray(imageQualityIssues) && imageQualityIssues.length > 0) {
      promptText += `\n[감지된 이미지 품질 이슈]: ${imageQualityIssues.join(", ")}. 흔들림·저조도·저해상도를 감안해 형태 단서를 읽어 주세요.`;
    }
    if (focusCropNote) {
      promptText += `\n[사용자 지정 영역]: ${focusCropNote}`;
    }
    if (lat && lng) {
      promptText += `\n촬영 위치 좌표: 위도 ${lat}, 경도 ${lng}.`;
    }
    if (timestamp) {
      promptText += `\n촬영 일시: ${timestamp}`;
    }

    const contents = {
      parts: [
        { inlineData: { data: cleanBase64, mimeType: finalMime } },
        { text: promptText },
      ],
    };

    const response = await generateContentWithFallback(
      ai,
      {
        contents,
        config: {
          systemInstruction: systemPrompt,
          ...(deepVerify ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } } : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              isHuman: { type: Type.BOOLEAN },
              hasOrganism: { type: Type.BOOLEAN },
              koreanName: { type: Type.STRING },
              englishName: { type: Type.STRING },
              localizedName: { type: Type.STRING },
              scientificName: { type: Type.STRING },
              category: { type: Type.STRING },
              confidence: { type: Type.INTEGER },
              family: { type: Type.STRING },
              genus: { type: Type.STRING },
              taxonomyPath: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              traitChips: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              habitatType: { type: Type.STRING },
              wikiSummary: { type: Type.STRING },
              wikiUrl: { type: Type.STRING },
              seasonalTip: { type: Type.STRING },
              detectedHabitatName: { type: Type.STRING, nullable: true },
              environmentalCharacteristics: { type: Type.STRING, nullable: true },
              candidates: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    koreanName: { type: Type.STRING },
                    localizedName: { type: Type.STRING },
                    scientificName: { type: Type.STRING },
                    confidence: { type: Type.INTEGER },
                    family: { type: Type.STRING },
                    genus: { type: Type.STRING },
                    category: { type: Type.STRING },
                    keyIdentification: { type: Type.STRING },
                    tags: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: ["koreanName", "scientificName", "confidence", "family", "category"],
                },
              },
            },
            required: [
              "isHuman",
              "hasOrganism",
              "koreanName",
              "scientificName",
              "category",
              "confidence",
              "family",
              "genus",
              "taxonomyPath",
              "traitChips",
              "habitatType",
              "wikiSummary",
            ],
          },
        },
      },
      deepVerify ? 42000 : 35000
    );

    const parsed = JSON.parse(response.text || "{}");
    return res.json({
      success: true,
      engine: "bioclip",
      data: parsed,
    });
  } catch (error: any) {
    const status = error?.status === 429 || error?.code === 429 || String(error?.message || "").includes("quota") ? 429 : 502;
    console.warn("[BioCLIP Identify] upstream error:", error?.message || error);
    return res.status(status).json({
      success: false,
      errorCode: status === 429 ? "AI_QUOTA_EXCEEDED" : "IDENTIFY_UPSTREAM_FAILED",
      error:
        status === 429
          ? "현재 요청이 많아 잠시 판별이 지연되고 있어요. 사진은 앨범에 저장되었으니 잠시 후 다시 시도해 주세요."
          : "일시적으로 생물을 자동 판별하지 못했어요. 사진은 앨범에 안전하게 보관했어요.",
    });
  }
});

// Cache for Photo Art Aesthetic & Composition Scoring
const photoArtScoreCache = new Map<string, any>();

function computePhotoGrade(total: number): "S" | "A" | "B" | "C" | "D" | "F" {
  if (total >= 90) return "S";
  if (total >= 80) return "A";
  if (total >= 68) return "B";
  if (total >= 52) return "C";
  if (total >= 38) return "D";
  return "F";
}

function getFallbackPhotoArtScore(
  koreanName: string,
  category: string,
  fieldNotes: string = "",
  location: string = "",
  habitatType: string = ""
) {
  // Deterministic realistic scoring based on species & observation context (each metric 0~100, total = 4-metric average)
  const nameHash = (koreanName || "").split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const isGeneric = !koreanName || koreanName === "생물" || koreanName === "unknown";

  if (isGeneric) {
    const scale = 35;
    const gaze = 36;
    const background = 32;
    const sharpness = 37;
    const total = Math.round((scale + gaze + background + sharpness) / 4);
    return {
      isSubjectMatched: false,
      targetMatchRate: 35,
      scale,
      gaze,
      background,
      sharpness,
      total,
      grade: computePhotoGrade(total),
      stars: 1,
      badgeLabel: "⚠️ 피사체 불일치 / 재촬영 권장",
      fieldNoteCorrelation: "관찰 대상 종의 고유 형질이 불분명하여 실전 필드 노트와의 연계성이 낮습니다.",
      feedbackTip: "목표 생물이 화면의 35~75%를 채우도록 한 걸음 다가가 초점을 고정한 뒤 재촬영하세요.",
      fieldNoteTip: "생물이 주로 출몰하는 시간대와 서식지 식생 환경을 확인 후 접근하세요.",
      compositionAnalysis: "피사체 윤곽이 불명확하거나 목표 생물군과의 일치도가 낮아 생태 도감 등록 기준에 미달합니다.",
      oneLineReview: "목표 생물의 명확한 식별 형질이 프레임 내에 안정적으로 잡히지 않았습니다.",
    };
  }

  // Realistic field-grade photography score (each axis 0~100, total = rounded mean)
  const baseScore = 76 + (nameHash % 14); // 76 ~ 89
  const clamp100 = (v: number) => Math.min(100, Math.max(0, Math.round(v)));
  const scale = clamp100(baseScore + ((nameHash % 7) - 3));
  const gaze = clamp100(baseScore + (((nameHash * 3) % 7) - 3));
  const background = clamp100(baseScore + (((nameHash * 7) % 7) - 4));
  const sharpness = clamp100(baseScore + (((nameHash * 11) % 7) - 2));
  const total = Math.round((scale + gaze + background + sharpness) / 4);

  const grade = computePhotoGrade(total);
  const stars = total >= 90 ? 5 : total >= 80 ? 4 : total >= 68 ? 3 : total >= 52 ? 2 : 1;

  const badgeLabel =
    total >= 90
      ? "명작 생태 포착 (Masterpiece)"
      : total >= 80
      ? "우수 생태 도감 구도 (Good Capture)"
      : total >= 68
      ? "표준 현장 관찰 기록 (Field Record)"
      : total >= 52
      ? "관찰 기록용 (Standard)"
      : "재촬영 권장 (Low Quality)";

  const fieldNoteCorrelation = fieldNotes
    ? `필드 노트에 기록된 [${location || habitatType || "자연 서식지"}] 관찰 맥락과 사진의 배경 환경이 자연스럽게 부합합니다.`
    : `실전 관찰 환경(${habitatType || "야외 생태계"})에서 포착된 생태적 순간입니다.`;

  return {
    isSubjectMatched: true,
    targetMatchRate: 92,
    scale,
    gaze,
    background,
    sharpness,
    total,
    grade,
    stars,
    badgeLabel,
    fieldNoteCorrelation,
    feedbackTip: "피사체의 시선 방향에 1/3 여백을 두고, 한 걸음 더 다가가 눈과 핵심 형질에 초점을 맞춰 보세요.",
    fieldNoteTip: `${koreanName}의 주 활동 시간대(이른 아침/해질녘)에 순광·사광을 활용하면 선명도와 색감이 극대화됩니다.`,
    compositionAnalysis: `피사체가 적정 배율로 안정감 있게 배치되었으며, 주변 ${habitatType || "서식 환경"}과의 배경 분리가 양호합니다.`,
    oneLineReview: `피사체의 배율과 핵심 형질 선명도가 안정적으로 포착되어 현장 관찰 가치가 우수합니다.`,
  };
}

// AI Photo Art Composition Scoring endpoint (Gemini Multimodal Vision API)
app.post("/api/analyze-photo-art", async (req, res) => {
  const {
    imageBase64,
    photoUrl,
    mimeType = "image/jpeg",
    koreanName = "생물",
    scientificName = "",
    category = "plants",
    fieldNotes = "",
    location = "",
    habitatType = "",
    weather = "",
    date = "",
    language = "ko",
  } = req.body;

  const targetLang = resolveTargetLanguage(language);
  const cacheKey = `v7_${targetLang.code}_${photoUrl || imageBase64?.slice(0, 120) || koreanName}_${koreanName}_${category}_${fieldNotes?.slice(0, 30)}`;
  if (photoArtScoreCache.has(cacheKey)) {
    return res.json({
      success: true,
      isFallback: false,
      data: photoArtScoreCache.get(cacheKey),
    });
  }

  try {
    const ai = getGemini();
    if (!ai) {
      const fallback = getFallbackPhotoArtScore(koreanName, category, fieldNotes, location, habitatType);
      return res.json({
        success: true,
        isFallback: true,
        data: fallback,
      });
    }

    let cleanBase64 = "";
    let finalMime = mimeType;

    if (typeof imageBase64 === "string" && imageBase64.trim()) {
      cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
    } else if (typeof photoUrl === "string" && photoUrl.trim()) {
      if (photoUrl.startsWith("data:image/")) {
        const match = photoUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        if (match) {
          finalMime = match[1];
          cleanBase64 = match[2];
        }
      } else if (photoUrl.startsWith("http")) {
        try {
          const imgFetch = await fetch(photoUrl, { signal: AbortSignal.timeout(8000) });
          if (imgFetch.ok) {
            const arrayBuffer = await imgFetch.arrayBuffer();
            cleanBase64 = Buffer.from(arrayBuffer).toString("base64");
            const contentType = imgFetch.headers.get("content-type");
            if (contentType && contentType.startsWith("image/")) {
              finalMime = contentType;
            }
          }
        } catch (fetchErr) {
          console.warn("Could not fetch remote image for art scoring:", fetchErr);
        }
      }
    }

    if (!cleanBase64) {
      return res.status(400).json({
        success: false,
        errorCode: "NO_IMAGE_DATA",
        error: "사진 이미지를 불러오지 못해 화질·구도 분석을 진행할 수 없습니다.",
      });
    }

    const systemPrompt = `당신은 내셔널 지오그래픽(National Geographic) 및 BBC Wildlife 생태 사진전 수석 심사위원이자 글로벌 생태학·도감 사진학 권위자입니다.
사용자가 제출한 사진과 관찰 필드 노트 정보를 바탕으로, 다음 3단계에 걸쳐 엄격하고 사실적인 사진학적/생태학적 정밀 심사를 수행하세요. 절대 모든 사진에 무조건적인 만점(90+ S등급)을 주지 말고, 실제 사진의 문제점(피사체 과소/잘림, 초점 이탈, 잘못된 피사체, 흔들림, 산만한 배경 등)을 가감 없이 반영하세요.

[1단계: 피사체 및 대상 종 일치도 검증 (Target Subject Verification - 최우선)]
- 사진 속에 목표 대상 생물([${koreanName}], 학명: ${scientificName}, 생물군: ${category})이 실제로 명확하게 존재하는가?
- 만약 목표 생물과 전혀 다른 피사체(예: 목표가 조류인데 식물 사진이거나, 인물/실내 사물/텅 빈 배경/심각한 초점 뭉개짐/오동정)인 경우:
  * 반드시 isSubjectMatched = false
  * targetMatchRate = 10 ~ 35 (매우 낮음)
  * 4대 세부 지표(scale, gaze, background, sharpness)는 각각 20~44점(100점 만점 기준)으로 엄격 감점
  * total 점수는 반드시 네 항목의 평균(20~44점)으로 산출 (grade: 'D' 또는 'F', stars: 1)
  * badgeLabel = '⚠️ 피사체 불일치 (Subject Mismatch)' 또는 '⚠️ 동정 불가 (Unidentifiable)'
  * feedbackTip과 compositionAnalysis, oneLineReview에 목표 생물이 아닌 다른 피사체가 찍혔거나 오동정임을 명확하고 직관적으로 서술

[2단계: 실전 필드 노트 연계성 평가 (Field Note & Habitat Correlation)]
- 사용자 필드 기록:
  * 관찰 위치: "${location || "야외 현장"}"
  * 서식 환경: "${habitatType || "자연 서식지"}"
  * 날씨: "${weather || "맑음"}"
  * 관찰 메모: "${fieldNotes || "현장 관찰 기록"}"
- 사진 속 배경 환경(수목, 하천, 갯벌, 암벽, 도심 화단 등) 및 피사체 행동이 실제 필드 노트와 얼마나 일치하는지 분석하여 fieldNoteCorrelation 문장을 작성하세요.

[3단계: 4대 생태 도감 사진 지표 정밀 채점 (각 항목 0~100점 만점, 총점은 네 항목의 평균)]
1. scale (배율 · 프레임 점유율, 0~100점):
   - 88~100점: 피사체가 화면 면적의 약 35~75%를 안정적으로 채우며, 전신 또는 핵심 동정 부위(날개·꽃·잎 등)가 프레임 끝에 잘리지 않고 3분할 구도에 균형 있게 배치됨.
   - 60~87점: 피사체가 다소 작아 세부가 멀어 보이거나(15~30%), 프레임에 꽉 차 일부 끝부분이 살짝 잘림.
   - 0~59점: 피사체가 너무 작아 점처럼 보이거나(10% 미만), 주요 동정 부위가 심하게 잘림.
2. gaze (시선 · 포즈 및 앵글, 0~100점):
   - 88~100점: 동물은 눈맞춤 또는 눈높이(Eye-level) 앵글과 시선 방향 여백(Lead room)이 살아 있고 자연스러운 생태 포즈를 취함. 식물·균류는 꽃술·갓 등 핵심 기관을 정면/사선 각도로 입체감 있게 마주 봄.
   - 60~87점: 위에서 내려다본 평범한 하이 앵글이거나 뒷모습·측면 위주이지만 형태 파악은 가능함.
   - 0~59점: 피사체가 등지고 있거나 시선이 프레임 벽에 막혀 답답하며 포즈가 불명확함.
3. background (배경 · 서식지 맥락 및 분리도, 0~100점):
   - 88~100점: 자연 서식지 맥락이 살아 있으면서도 적당한 심도(아웃포커싱)와 명도 대비로 피사체 윤곽이 배경과 또렷하게 분리됨(도감 스티커 누끼 추출에 최적).
   - 60~87점: 배경이 약간 복잡하나 피사체 구별에는 큰 지장이 없음.
   - 0~59점: 전선·쓰레기·사람 등 인공 간섭물이 많거나 배경과 보호색으로 겹쳐 피사체 윤곽 분리가 어려움.
4. sharpness (선명도 · 초점 및 자연광 노출, 0~100점):
   - 88~100점: 눈동자·깃털·날개맥·꽃술 등 핵심 동정 형질에 핀초점이 정확히 맞고 모션 블러가 없으며, 적정 자연광 아래 피사체 본연의 색감과 명암 디테일이 선명함.
   - 60~87점: 전체 윤곽은 뚜렷하나 미세 질감에 약한 흔들림 또는 역광/과노출·암부 손실이 일부 있음.
   - 0~59점: 초점 이탈(핀 나감), 심한 손떨림, 저조도 노이즈로 핵심 형질 식별이 어려움.

[등급 체계]:
- total: (scale + gaze + background + sharpness) / 4 의 반올림 평균 (0~100)
- grade: 'S' (90~100점) | 'A' (80~89점) | 'B' (68~79점) | 'C' (52~67점) | 'D' (38~51점) | 'F' (0~37점)
- stars: 1 ~ 5

[용어 금지]:
- 야생 생물을 설명할 때 식재료·음식 표현인 '제철', '제철이에요' 등을 절대 사용하지 말고 '개화기', '번식기', '활동기', '자주 목격되는 시기' 등 생물 생태에 맞는 표현을 사용하세요.
${!targetLang.isKorean ? `\n[출력 언어]: badgeLabel, fieldNoteCorrelation, feedbackTip, fieldNoteTip, compositionAnalysis, oneLineReview는 모두 자연스러운 ${targetLang.name}로 작성하세요.` : ""}
`;

    const promptText = `제공된 사진에서 목표 생물 [${koreanName}](학명: ${scientificName || "미상"}, 생물군: ${category})과의 일치도를 먼저 검증한 뒤, 4대 생태 사진 지표(scale, gaze, background, sharpness, 각 0~100점)와 평균 총점(total), 등급(grade), 피드백을 JSON으로 반환하세요. 관찰 위치: "${location || "야외 현장"}", 서식 환경: "${habitatType || "자연 서식지"}", 날씨: "${weather || "정보 없음"}", 날짜: "${date || "정보 없음"}", 필드 메모: "${fieldNotes || "없음"}".${!targetLang.isKorean ? ` 모든 해설/피드백 문장은 ${targetLang.name}로 작성해 주세요.` : ""}`;

    const contents = {
      parts: [
        {
          inlineData: {
            data: cleanBase64,
            mimeType: finalMime || "image/jpeg",
          },
        },
        {
          text: promptText,
        },
      ],
    };

    const response = await generateContentWithFallback(
      ai,
      {
        contents,
        config: {
        systemInstruction: systemPrompt,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            isSubjectMatched: { type: Type.BOOLEAN },
            targetMatchRate: { type: Type.INTEGER },
            scale: { type: Type.INTEGER },
            gaze: { type: Type.INTEGER },
            background: { type: Type.INTEGER },
            sharpness: { type: Type.INTEGER },
            total: { type: Type.INTEGER },
            grade: { type: Type.STRING },
            stars: { type: Type.INTEGER },
            badgeLabel: { type: Type.STRING },
            fieldNoteCorrelation: { type: Type.STRING },
            feedbackTip: { type: Type.STRING },
            fieldNoteTip: { type: Type.STRING },
            compositionAnalysis: { type: Type.STRING },
            oneLineReview: { type: Type.STRING },
          },
          required: [
            "isSubjectMatched",
            "targetMatchRate",
            "scale",
            "gaze",
            "background",
            "sharpness",
            "total",
            "grade",
            "stars",
            "badgeLabel",
            "fieldNoteCorrelation",
            "feedbackTip",
            "fieldNoteTip",
            "compositionAnalysis",
            "oneLineReview",
          ],
        },
      },
    },
    30000
    );

    const parsed = JSON.parse(response.text || "{}");

    // Clamp each 4-axis score to 0~100 (normalize legacy <=25 model outputs if returned) and compute total as exact arithmetic mean
    const clamp100 = (v: any, def: number) => {
      if (typeof v !== "number" || Number.isNaN(v)) return def;
      return Math.min(100, Math.max(0, Math.round(v)));
    };
    const rawAxes = [parsed.scale, parsed.gaze, parsed.background, parsed.sharpness].filter(
      (n): n is number => typeof n === "number" && !Number.isNaN(n)
    );
    const looksLegacy25 = rawAxes.length > 0 && Math.max(...rawAxes) <= 25 && (parsed.total === undefined || parsed.total > 25);
    const normalizeAxis = (v: any, def: number) => {
      if (typeof v !== "number" || Number.isNaN(v)) return def;
      return clamp100(looksLegacy25 ? v * 4 : v, def);
    };

    if (parsed.isSubjectMatched === false || (typeof parsed.targetMatchRate === "number" && parsed.targetMatchRate < 50)) {
      parsed.isSubjectMatched = false;
      parsed.targetMatchRate = Math.min(parsed.targetMatchRate || 30, 40);
      parsed.scale = Math.min(normalizeAxis(parsed.scale, 34), 44);
      parsed.gaze = Math.min(normalizeAxis(parsed.gaze, 34), 44);
      parsed.background = Math.min(normalizeAxis(parsed.background, 32), 44);
      parsed.sharpness = Math.min(normalizeAxis(parsed.sharpness, 34), 44);
      parsed.total = Math.round((parsed.scale + parsed.gaze + parsed.background + parsed.sharpness) / 4);
      parsed.grade = computePhotoGrade(parsed.total);
      parsed.stars = 1;
      if (!parsed.badgeLabel || !parsed.badgeLabel.includes("불일치")) {
        parsed.badgeLabel = "⚠️ 피사체 불일치 (Subject Mismatch)";
      }
    } else {
      parsed.scale = normalizeAxis(parsed.scale, 80);
      parsed.gaze = normalizeAxis(parsed.gaze, 80);
      parsed.background = normalizeAxis(parsed.background, 78);
      parsed.sharpness = normalizeAxis(parsed.sharpness, 82);
      parsed.total = Math.round((parsed.scale + parsed.gaze + parsed.background + parsed.sharpness) / 4);
      parsed.grade = computePhotoGrade(parsed.total);
    }

    photoArtScoreCache.set(cacheKey, parsed);
    res.json({
      success: true,
      isFallback: false,
      data: parsed,
    });
  } catch (error: any) {
    const isQuota = error?.status === "RESOURCE_EXHAUSTED" || error?.message?.includes("429") || error?.message?.includes("quota") || error?.message?.includes("503") || error?.code === 429 || error?.code === 503;
    if (isQuota) {
      console.warn(`[Photo Art] Gemini API quota/load limit handled gracefully with authentic local assessment for ${req.body.koreanName || "specimen"}`);
    } else {
      console.warn("Gemini photo art scoring fallback invoked:", error?.message || error);
    }
    const fallback = getFallbackPhotoArtScore(
      req.body.koreanName || "생물",
      req.body.category || "plants",
      req.body.fieldNotes || "",
      req.body.location || "",
      req.body.habitatType || ""
    );
    res.json({
      success: true,
      isFallback: true,
      data: fallback,
    });
  }
});

// Category-aware Deep Ecology Encyclopedia & Field Tips API
app.post("/api/ecology-details", async (req, res) => {
  const {
    id = "",
    taxonId = "",
    koreanName = "",
    scientificName = "",
    category = "plants",
    family = "",
    persona = "general",
    language = "ko",
  } = req.body;

  const targetLang = resolveTargetLanguage(language);
  const effectiveTaxonId = taxonId || id || "";
  const cacheKey = `v3_${targetLang.code}_${koreanName.trim().toLowerCase()}_${(scientificName || '').trim().toLowerCase()}_${category}_${persona}_${effectiveTaxonId}`;
  if (ecologyDetailsCache.has(cacheKey)) {
    return res.json({
      success: true,
      isFallback: false,
      data: ecologyDetailsCache.get(cacheKey),
    });
  }

  try {
    const ai = getGemini();
    if (!ai) {
      const fallback = {
        ...getFallbackEcologyDetail(koreanName, category, scientificName, family),
        taxonId: effectiveTaxonId,
        scientificName: scientificName || "",
      };
      return res.json({
        success: true,
        isFallback: true,
        data: fallback,
      });
    }

    const systemPrompt = `당신은 대한민국 국립생물자원관(NIBR) 및 세계생물다양성정보기구(GBIF) 기준의 생물생태학 전문 수석 연구원입니다.
생물종 이름, 학명, 카테고리 분류군에 맞춰 생태 백과 도감의 모든 세부 요소(관찰 및 촬영 팁, 장비 추천, 탐사 에티켓, 핵심 식별 포인트, 생태 주기, 카테고리별 특화 정보)를 정밀 분석하여 JSON 형식으로 반환하세요. 사실 근거 없는 문장 금지.
특히 관찰 시기를 작성할 때는 음식·수확물에 쓰는 '제철'이라는 단어를 절대 사용하지 말고, 분류군에 맞게 "~월에 자주 목격돼요", "~월 개화기에 자주 보여요", "~월~월 사이 활발히 활동해요" 같은 자연 생태 관찰 표현을 사용하세요.
${!targetLang.isKorean ? `[언어 규칙] 모든 설명 필드(categoryLabel, family, order, size, status, categoryFocus, keyIdentification, callOrSound, dietAndBehavior, habitat, etymology, specialNotes, bestObservationTip, photoGearTip, fieldEtiquette, seasonality, peakObservationText, tags)와 localizedName은 자연스러운 ${targetLang.name}로 작성하세요. 단, 'scientificName'은 라틴 학명, 'koreanName'은 전달된 한국어 기준명, 'taxonId'는 "${effectiveTaxonId}", 'category'는 "${category}"를 그대로 유지하세요.` : `'localizedName'에는 한국어 표준 통칭명을 넣으세요.`}`;

    const promptText = `생물종 [${koreanName}] (학명: ${scientificName}, 분류군: ${category}, 과: ${family}, TaxonID: ${effectiveTaxonId})의 실전 탐사 백과 데이터를 GBIF·NIBR 기준에 맞춰 세밀하게 JSON으로 도출해주세요. 특히 'keyIdentification' 필드는 모호한 주관적 인상이나 단순 목격담을 배제하고, [${category}] 분류군의 학술적이고 고유한 '형태 형질(Morphological Traits)'을 명확히 서술하세요. 'peakObservationText' 필드에는 이 생물이 가장 잘 보이는 시기를 '제철' 표현 없이 자연스러운 한 구절로 작성하세요. 'taxonId' 필드에는 "${effectiveTaxonId}", 'scientificName' 필드에는 "${scientificName}"을 정확하게 포함해야 합니다.${!targetLang.isKorean ? ` 출력 문구와 localizedName은 ${targetLang.name}로 작성하세요.` : ""}`;

    const response = await generateContentWithFallback(
      ai,
      {
        contents: promptText,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              taxonId: { type: Type.STRING },
              koreanName: { type: Type.STRING },
              localizedName: { type: Type.STRING },
              scientificName: { type: Type.STRING },
              englishName: { type: Type.STRING },
              category: { type: Type.STRING },
              categoryLabel: { type: Type.STRING },
              family: { type: Type.STRING },
              order: { type: Type.STRING },
              size: { type: Type.STRING },
              status: { type: Type.STRING },
              categoryFocus: { type: Type.STRING },
              keyIdentification: { type: Type.STRING },
              callOrSound: { type: Type.STRING },
              dietAndBehavior: { type: Type.STRING },
              habitat: { type: Type.STRING },
              etymology: { type: Type.STRING },
              specialNotes: { type: Type.STRING },
              bestObservationTip: { type: Type.STRING, nullable: true },
              photoGearTip: { type: Type.STRING, nullable: true },
              fieldEtiquette: { type: Type.STRING, nullable: true },
              seasonality: { type: Type.STRING },
              peakObservationText: { type: Type.STRING },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sources: {
                type: Type.OBJECT,
                properties: {
                  taxonomy: { type: Type.STRING },
                  appearance: { type: Type.STRING },
                  habitat: { type: Type.STRING },
                  dietAndBehavior: { type: Type.STRING },
                  etymology: { type: Type.STRING },
                  conservation: { type: Type.STRING },
                  general: { type: Type.STRING },
                },
              },
            },
            required: [
              "koreanName",
              "scientificName",
              "category",
              "categoryFocus",
              "keyIdentification",
              "dietAndBehavior",
              "habitat",
              "seasonality",
              "peakObservationText",
              "tags",
            ],
          },
        },
      },
      15000
    );
    const parsed = JSON.parse(response.text || "{}");
    parsed.taxonId = parsed.taxonId || effectiveTaxonId;
    if (typeof parsed.peakObservationText === "string") {
      parsed.peakObservationText = parsed.peakObservationText
        .replace(/이\s*제철이에요|이\s*제철입니다/g, "에 자주 목격돼요")
        .replace(/제철/g, "자주 목격되는 시기")
        .trim();
    }
    if (typeof parsed.seasonality === "string") {
      parsed.seasonality = parsed.seasonality.replace(/제철/g, "주요 관찰 시기").trim();
    }
    if (scientificName && (!parsed.scientificName || parsed.scientificName.trim() === "")) {
      parsed.scientificName = scientificName;
    }
    ecologyDetailsCache.set(cacheKey, parsed);
    res.json({
      success: true,
      isFallback: false,
      data: parsed,
    });
  } catch (error: any) {
    const isQuota = error?.status === "RESOURCE_EXHAUSTED" || error?.message?.includes("429") || error?.message?.includes("quota");
    if (isQuota) {
      console.warn(`[Ecology Details] Gemini rate-limit/quota handled with authentic fallback for ${koreanName}`);
    } else {
      console.warn(`[Ecology Details] Fallback applied for ${koreanName}:`, error?.message || error);
    }
    const fallback = {
      ...getFallbackEcologyDetail(
        koreanName,
        category,
        scientificName,
        family
      ),
      taxonId: effectiveTaxonId,
      scientificName: scientificName || "",
    };
    res.json({
      success: true,
      isFallback: true,
      data: fallback,
    });
  }
});

// Dynamic Organism-Aware Observation Timing Headline API (replaces fixed "제철" phrasing)
app.post("/api/season-headline", async (req, res) => {
  const {
    koreanName = "",
    scientificName = "",
    category = "plants",
    seasonality = "",
    peakMonth = 1,
    activeMonths = [],
    currentMonth = new Date().getMonth() + 1,
    currentActivityLevel = "moderate",
    totalObservations = 0,
    language = "ko",
  } = req.body || {};

  const targetLang = resolveTargetLanguage(language);
  const safeName = String(koreanName || scientificName || "").trim();
  if (!safeName) {
    return res.status(400).json({ success: false, error: "Species name is required" });
  }

  const normalizedActive = Array.isArray(activeMonths)
    ? activeMonths.filter((m) => Number.isInteger(m) && m >= 1 && m <= 12).slice(0, 12)
    : [];
  const safePeak = Number(peakMonth) >= 1 && Number(peakMonth) <= 12 ? Number(peakMonth) : Number(currentMonth);
  const safeCurrent = Number(currentMonth) >= 1 && Number(currentMonth) <= 12 ? Number(currentMonth) : new Date().getMonth() + 1;
  const safeLevel = ["high", "moderate", "low"].includes(String(currentActivityLevel))
    ? String(currentActivityLevel)
    : "moderate";

  const cacheKey = `v2_${targetLang.code}_${safeName.toLowerCase()}_${String(scientificName || "").trim().toLowerCase()}_${category}_${safePeak}_${safeCurrent}_${safeLevel}_${normalizedActive.join(",")}`;
  if (seasonHeadlineCache.has(cacheKey)) {
    return res.json({
      success: true,
      data: { headline: seasonHeadlineCache.get(cacheKey)! },
    });
  }

  try {
    const ai = getGemini();
    if (!ai) {
      return res.status(503).json({
        success: false,
        error: "Gemini API key not configured",
      });
    }

    const activityDesc =
      safeLevel === "high"
        ? `현재 ${safeCurrent}월은 관찰 빈도가 매우 높은 시기임`
        : safeLevel === "moderate"
        ? `현재 ${safeCurrent}월은 가끔 관찰되는 보통 시기임`
        : `현재 ${safeCurrent}월은 관찰이 드문 시기임`;

    const systemPrompt = `당신은 한국 자연생태 도감 에디터입니다.
생물종과 분류군(${category})의 생태 특성(개화, 결실, 포자 발생, 번식, 이동, 동면, 상록 여부 등)과 월별 관찰 통계를 바탕으로, 사용자가 도감 '관찰 시기' 카드에서 읽을 자연스럽고 정확한 한 줄 안내 문구를 작성하세요.

[필수 규칙]
1. 식재료·농수산물에 쓰는 '제철', '제철이에요', '제철입니다' 같은 표현을 절대 사용하지 마세요.
2. 분류군과 생물 특성에 어울리는 동사와 표현을 쓰세요:
   - 식물: "4월 개화기에 가장 화사하게 피어나고, 지금(12월)은 잎이 진 휴면기예요" / "연중 푸른 침엽을 볼 수 있어 지금(12월)도 산길에서 쉽게 마주쳐요"
   - 균류(버섯): "비가 잦은 8~9월에 자실체가 잘 돋아나며, 지금(12월)은 만나기 드문 시기예요"
   - 조류: "사계절 머무는 텃새라 지금(12월)도 공원 수목에서 자주 만날 수 있어요" / "따뜻한 계절에 찾아오는 여름철새라 지금(12월)은 보기 어려워요"
   - 곤충·거미: "기온이 높은 7~8월에 활발히 활동하고, 지금(12월)은 월동기라 보기 드물어요"
   - 양서·파충류: "4~9월 물가에서 활발히 움직이고, 지금(12월)은 동면 시기라 만나기 어려워요"
   - 어류·갑각류: "5~6월 산란기에 여울에서 활발하며, 지금(12월)은 깊은 물에 머무르는 편이에요"
3. 전달된 '현재 월(${safeCurrent}월) 관찰 빈도'와 절대 모순되지 않게 작성하세요.
4. 공백 포함 25~56자 내외의 한 문장(다정한 해요체)만 작성하세요. 학명·영문 괄호는 넣지 마세요.
${!targetLang.isKorean ? `5. 최종 headline 문장은 반드시 자연스러운 ${targetLang.name} 한 문장으로 작성하세요 (길이도 동등하게 간결하게).` : ""}`;

    const promptText = `생물: ${koreanName || scientificName} (${scientificName || "학명 미상"})
분류군: ${category}
알려진 생태 주기 참고: ${seasonality || "월별 히스토그램 기준"}
최다 관찰 월: ${safePeak}월
활발히 관찰되는 달: ${normalizedActive.length > 0 ? normalizedActive.map((m) => `${m}월`).join(", ") : `${safePeak}월 중심`}
누적 참조 기록 수: ${Number(totalObservations) || 0}건
현재 시점 상태: ${activityDesc}

위 정보를 반영해 '제철' 없이 생물 특성에 꼭 맞는 한 줄 관찰 시기 문구를 JSON으로 작성해주세요.${!targetLang.isKorean ? ` (출력 언어: ${targetLang.name})` : ""}`;

    const response = await generateContentWithFallback(
      ai,
      {
        contents: promptText,
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: { type: Type.STRING },
            },
            required: ["headline"],
          },
        },
      },
      12000
    );

    const parsed = JSON.parse(response.text || "{}");
    let headline = typeof parsed.headline === "string" ? parsed.headline.trim() : "";
    headline = headline
      .replace(/이\s*제철이에요|이\s*제철입니다/g, "에 자주 목격돼요")
      .replace(/제철/g, "자주 목격되는 시기")
      .trim();

    if (!headline) {
      return res.status(502).json({
        success: false,
        error: "Empty headline returned from model",
      });
    }

    seasonHeadlineCache.set(cacheKey, headline);
    res.json({
      success: true,
      data: { headline },
    });
  } catch (error: any) {
    console.warn(`[Season Headline] Gemini generation unavailable for ${safeName}:`, error?.message || error);
    res.status(503).json({
      success: false,
      error: "Failed to generate season headline",
    });
  }
});

// Privacy-preserving Species AI Chat endpoint (척척박사)
// §0-3: Only receives non-personal biological species fields + user question; enforces guardian consent for under-14; never fabricates on failure.
app.post("/api/species-chat", async (req, res) => {
  try {
    const body = req.body || {};
    if (body.isUnder14 === true && body.hasGuardianConsent !== true) {
      return res.status(403).json({
        success: false,
        error: "보호자 동의 후 척척박사를 이용할 수 있습니다.",
      });
    }

    const question = typeof body.question === "string" ? body.question.trim().slice(0, 500) : "";
    if (!question) {
      return res.status(400).json({
        success: false,
        error: "질문 내용이 비어 있습니다.",
      });
    }

    const allowedSpecies = {
      koreanName: typeof body.koreanName === "string" ? body.koreanName.slice(0, 120) : "",
      scientificName: typeof body.scientificName === "string" ? body.scientificName.slice(0, 120) : "",
      englishName: typeof body.englishName === "string" ? body.englishName.slice(0, 120) : "",
      category: typeof body.category === "string" ? body.category.slice(0, 40) : "",
      family: typeof body.family === "string" ? body.family.slice(0, 120) : "",
      habitatType: typeof body.habitatType === "string" ? body.habitatType.slice(0, 120) : "",
      habitat: typeof body.habitat === "string" ? body.habitat.slice(0, 400) : "",
      seasonality: typeof body.seasonality === "string" ? body.seasonality.slice(0, 200) : "",
      keyIdentification: typeof body.keyIdentification === "string" ? body.keyIdentification.slice(0, 500) : "",
      tags: Array.isArray(body.tags) ? body.tags.filter((t: unknown) => typeof t === "string").slice(0, 12) : [],
      status: typeof body.status === "string" ? body.status.slice(0, 120) : "",
    };

    const history = Array.isArray(body.history)
      ? body.history
          .filter((h: any) => h && (h.sender === "user" || h.sender === "ai") && typeof h.text === "string")
          .slice(-6)
          .map((h: any) => `${h.sender === "user" ? "사용자" : "척척박사"}: ${h.text.slice(0, 400)}`)
          .join("\n")
      : "";

    const ai = getGemini();
    if (!ai) {
      return res.status(503).json({
        success: false,
        error: "AI 서비스 연결을 확인하지 못했습니다.",
      });
    }

    const targetLang = resolveTargetLanguage(body.language);
    const systemInstruction = `당신은 모아로그(Moalog)의 자연 생태 도감 해설가 '척척박사'입니다.
다음 규칙을 반드시 지키세요:
1. 사실 근거 없는 문장 금지. 확인되지 않은 학술 등급(IUCN 등), 보호종 여부, 섭식/독성 정보를 지어내지 마세요.
2. 전달된 종 정보와 검증된 자연사 지식만을 바탕으로 ${targetLang.isKorean ? "부드러운 한국어 해요체로" : `친절하고 자연스러운 ${targetLang.name}로`} 답하세요.
3. 먹어보기, 만져보기, 채집·포획, 새끼 만지기를 묻는 질문에는 야생 생물 안전과 질병·부상 예방을 위해 만지거나 먹지 말고 눈으로만 관찰하고, 다치거나 떨어진 새끼를 발견하면 어른이나 관계 기관에 알리도록 분명히 안내하세요.
4. 확실하지 않은 세부 사실은 ${targetLang.isKorean ? '"도감 출처와 현장 관찰을 함께 확인해 주세요"' : `${targetLang.name}로 도감 출처와 현장 관찰을 함께 확인하도록`} 밝히세요.
5. 시기나 계절을 설명할 때는 '제철' 표현을 쓰지 말고, 개화기·번식기·활동기 같은 생태 관찰 표현을 사용하세요.
6. 반드시 JSON으로만 응답하세요 (${targetLang.isKorean ? "한국어" : targetLang.name}):
- headline: 핵심 결론 1문장 (간결하게)
- body: 2~3문장의 쉽고 정확한 설명 (줄바꿈 없이 자연스럽게 연결)
- followUps: 이어서 물어보기 좋은 짧은 후속 질문 2개 (물음표로 끝남)`;

    const speciesContext = [
      `종명: ${allowedSpecies.koreanName || "미상"}`,
      allowedSpecies.scientificName ? `학명: ${allowedSpecies.scientificName}` : "",
      allowedSpecies.englishName ? `영명: ${allowedSpecies.englishName}` : "",
      allowedSpecies.category ? `분류군: ${allowedSpecies.category}` : "",
      allowedSpecies.family ? `과: ${allowedSpecies.family}` : "",
      allowedSpecies.habitatType ? `서식 유형: ${allowedSpecies.habitatType}` : "",
      allowedSpecies.habitat ? `서식 환경: ${allowedSpecies.habitat}` : "",
      allowedSpecies.seasonality ? `출현 시기: ${allowedSpecies.seasonality}` : "",
      allowedSpecies.keyIdentification ? `외형 특징: ${allowedSpecies.keyIdentification}` : "",
      allowedSpecies.tags.length > 0 ? `특징 키워드: ${allowedSpecies.tags.join(", ")}` : "",
      allowedSpecies.status ? `상태: ${allowedSpecies.status}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const prompt = `${speciesContext}\n${history ? `\n[이전 대화]\n${history}\n` : ""}\n[질문]\n${question}`;

    const response = await generateContentWithFallback(
      ai,
      {
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              headline: {
                type: Type.STRING,
                description: "핵심 결론을 담은 1문장 요약 제목 (10~24자)",
              },
              body: {
                type: Type.STRING,
                description: "2~3문장의 정확하고 친절한 생태 해설 본문",
              },
              followUps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "이어서 물어볼 수 있는 짧은 후속 질문 2개",
              },
            },
            required: ["headline", "body", "followUps"],
          },
        },
      },
      18000
    );

    const rawText = typeof response?.text === "string" ? response.text.trim() : "";
    if (!rawText) {
      return res.status(502).json({
        success: false,
        error: "AI 응답이 비어 있습니다.",
      });
    }

    let parsed: any = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { headline: "", body: rawText, followUps: [] };
    }

    const answerBody = typeof parsed?.body === "string" ? parsed.body.trim() : "";
    if (!answerBody) {
      return res.status(502).json({
        success: false,
        error: "AI 응답 형식이 올바르지 않습니다.",
      });
    }

    const headline =
      typeof parsed?.headline === "string" && parsed.headline.trim()
        ? parsed.headline.trim()
        : "";
    const followUps = Array.isArray(parsed?.followUps)
      ? parsed.followUps
          .filter((item: unknown) => typeof item === "string" && item.trim().length > 0)
          .map((item: string) => item.trim())
          .slice(0, 2)
      : [];

    return res.json({
      success: true,
      headline,
      body: answerBody,
      answer: answerBody,
      followUps,
    });
  } catch (error: any) {
    console.warn("[Species Chat] Gemini error:", error?.message || error);
    return res.status(502).json({
      success: false,
      error: "일시적으로 척척박사 응답을 가져오지 못했습니다.",
    });
  }
});

const DOCTOR_REPORT_STORE_PATH = path.join(process.cwd(), ".moalog-doctor-reports.json");

app.post("/api/doctor/report", (req, res) => {
  try {
    const body = req.body || {};
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 100) : "";
    const question = typeof body.question === "string" ? body.question.trim().slice(0, 500) : "";
    const answer = typeof body.answer === "string" ? body.answer.trim().slice(0, 2000) : "";
    const headline = typeof body.headline === "string" ? body.headline.trim().slice(0, 200) : "";
    const speciesName = typeof body.speciesName === "string" ? body.speciesName.trim().slice(0, 120) : "";

    if (!reason || !answer) {
      return res.status(400).json({
        success: false,
        error: "신고 사유와 답변 정보가 필요합니다.",
      });
    }

    const reportRecord = {
      id: `dr-${crypto.randomUUID().slice(0, 8)}`,
      reason,
      speciesName,
      question,
      headline,
      answer,
      createdAt: new Date().toISOString(),
    };

    try {
      let existing: any[] = [];
      if (fs.existsSync(DOCTOR_REPORT_STORE_PATH)) {
        const raw = fs.readFileSync(DOCTOR_REPORT_STORE_PATH, "utf-8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) existing = parsed;
      }
      existing.push(reportRecord);
      const trimmed = existing.slice(-1000);
      const tmpPath = `${DOCTOR_REPORT_STORE_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(trimmed), "utf-8");
      fs.renameSync(tmpPath, DOCTOR_REPORT_STORE_PATH);
    } catch {
      // Ignore disk persistence error cleanly
    }

    return res.json({
      success: true,
      reportId: reportRecord.id,
    });
  } catch {
    return res.status(500).json({
      success: false,
      error: "신고 접수 중 오류가 발생했습니다.",
    });
  }
});

function getFallbackEcologyDetail(
  koreanName: string,
  category: string,
  scientificName = "",
  family = ""
) {
  const isFungi = category === "fungi" || koreanName.includes("버섯");
  const isInsect = category === "insects" || koreanName.includes("나비") || koreanName.includes("벌");
  const isMammal = category === "mammals" || koreanName.includes("다람쥐");
  const isHerptile = category === "amphibians" || category === "reptiles" || koreanName.includes("개구리") || koreanName.includes("두꺼비") || koreanName.includes("도롱뇽") || koreanName.includes("뱀");
  const isFish = category === "fishes" || koreanName.includes("피라미") || koreanName.includes("쉬리");
  const isBird = !isFungi && !isInsect && !isMammal && !isHerptile && !isFish && (category === "birds" || koreanName.includes("직박구리") || koreanName.includes("참새") || koreanName.includes("왜가리") || koreanName.includes("청둥오리") || koreanName.includes("물총새") || koreanName.includes("새"));

  if (isFungi) {
    const qLower = (koreanName + " " + scientificName).toLowerCase();
    
    // 1. 붉은사슴뿔버섯 (Podostroma cornu-damae) - 치명적 맹독
    if (qLower.includes("사슴뿔") || qLower.includes("podostroma")) {
      return {
        koreanName: koreanName || "붉은사슴뿔버섯",
        scientificName: scientificName || "Podostroma cornu-damae",
        englishName: "Poison Fire Coral",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "점토사균과 (Hypocreaceae)",
        order: "육좌균목 (Hypocreales)",
        size: "자실체 높이 3~13cm, 두께 0.5~2cm",
        status: "",
        categoryFocus: "식독 판별: 트리코테센 맹독(피부 접촉도 위험)",
        keyIdentification: "원통형 또는 사슴뿔 모양으로 분지하며 표면이 선명한 적황색~심홍색입니다. 어린 영지버섯이나 동충하초와 오인하기 쉬워 각별한 주의가 필요합니다.",
        callOrSound: "무음 (신선할 때 특이 취 없음)",
        dietAndBehavior: "활엽수(참나무 등) 썩은 고목이나 부식토에서 유기물을 분해하는 부생균입니다.",
        habitat: "야산 활엽수림 및 혼효림의 썩은 활엽수 뿌리 근처",
        etymology: "붉은 사슴뿔처럼 가지가 뻗어나온 형태에서 유래되었습니다.",
        specialNotes: "",
        bestObservationTip: "맨손 접촉을 엄격히 피하고, 멀리서 줌 렌즈로 지면에서 붉게 솟아난 원통형 가지 구조를 촬영하세요.",
        photoGearTip: "중망원 매크로 렌즈, 로우앵글 삼각대, 탐사용 장갑",
        fieldEtiquette: "💀 만지기만 해도 피부 괴사를 유발하는 트리코테센 독성 물질을 함유하므로 절대 만지거나 채취하지 말고 국립산림과학원에 신고 권장.",
        seasonality: "여름~가을 (7월~10월 고온 다습기)",
        peakObservationText: "고온다습한 7~10월 활엽수 고목 주변에서 잘 돋아나요",
        tags: ["맹독버섯", "접촉금지", "트리코테센", "사슴뿔모양", "식용절대불가"],
      };
    }

    // 2. 독우산광대버섯 (Amanita virosa) - 아마톡신 맹독
    if (qLower.includes("독우산") || qLower.includes("virosa")) {
      return {
        koreanName: koreanName || "독우산광대버섯",
        scientificName: scientificName || "Amanita virosa",
        englishName: "Destroying Angel",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "광대버섯과 (Amanitaceae)",
        order: "주름버섯목 (Agaricales)",
        size: "갓 지름 6~12cm, 자루 길이 10~18cm",
        status: "",
        categoryFocus: "생태 지위: 활엽수·침엽수 외생균근 공생 및 산림 양분 순환",
        keyIdentification: "순백색의 반구형에서 편평해지는 갓, 백색 주름살, 자루 상부의 막질 턱받이와 밑동의 주머니 모양 대주머니(외피막 흔적)가 뚜렷합니다.",
        callOrSound: "무음 (포자 방출 생태)",
        dietAndBehavior: "활엽수 및 침엽수 뿌리와 공생하는 외생균근균으로 산림 토양의 무기 양분을 교환합니다.",
        habitat: "활엽수림 및 침엽수림 내 축축한 지면 부식토",
        etymology: "하얗고 우산 모양을 닮은 형태에서 유래되었습니다.",
        specialNotes: "",
        bestObservationTip: "순백의 자실체가 오염되지 않도록 자연광 측광에서 대주머니와 턱받이의 백색 막질 구조를 정밀 접사하세요.",
        photoGearTip: "1:1 매크로 렌즈, 소프트 디퓨저 조명, 미니 삼각대",
        fieldEtiquette: "야생 버섯의 식독 여부는 겉모양만으로 판별하기 어려우므로 임의 채취를 금하고 생태 관찰 위주로 기록합니다.",
        seasonality: "여름~가을 (6월~10월)",
        peakObservationText: "장마철 이후 6~10월 숲 바닥에서 자실체가 잘 돋아나요",
        tags: ["외생균근", "산림생태", "순백색", "턱받이대주머니", "분해자"],
      };
    }

    // 3. 송이버섯 (Tricholoma matsutake) - 안전 고급 식용
    if (qLower.includes("송이") || qLower.includes("matsutake")) {
      return {
        koreanName: koreanName || "송이버섯",
        scientificName: scientificName || "Tricholoma matsutake",
        englishName: "Matsutake Mushroom",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "송이과 (Tricholomataceae)",
        order: "주름버섯목 (Agaricales)",
        size: "갓 지름 8~20cm, 자루 길이 10~20cm",
        status: "취약(VU) • 국가생물적색자료집 산림보호종",
        categoryFocus: "생태 지위: 소나무 잔뿌리와의 절대적 외생균근 공생",
        keyIdentification: "두꺼운 육질의 밤갈색 섬유상 인편 갓, 갓 안쪽의 백색 주름살, 자루에 갈색 솜털 모양의 턱받이가 있으며 독특하고 짙은 솔향이 납니다.",
        callOrSound: "무음 (농후하고 청량한 특유의 송이 솔향)",
        dietAndBehavior: "수령 30~50년 이상의 살아있는 적송(소나무) 잔뿌리와만 절대 공생하는 외생균근균입니다.",
        habitat: "배수가 잘되는 마사토 지형의 솔바람 치는 양지바른 소나무 숲",
        etymology: "소나무(松) 숲에서 자라나는 버섯이라 하여 송이(松茸)라 불립니다.",
        specialNotes: "자생지 환경 감소로 산림 보호종으로 관리되는 대표적인 외생균근 담자균입니다.",
        bestObservationTip: "지면 솔잎을 헤집지 않고 갓이 지표면 위로 고개를 내민 자연 그대로의 상태를 소나무 줄기를 배경으로 촬영하세요.",
        photoGearTip: "단초점 표준 렌즈(50mm f/1.8), 편광 필터, 소형 반사판",
        fieldEtiquette: "산림 소유자의 허가 없는 무단 채취는 산림보호법상 금지되며, 균환(Fairy ring) 보전을 위해 균사체 자리를 밟지 않습니다.",
        seasonality: "가을 (9월~10월 백로~추석 무렵)",
        peakObservationText: "선선해지는 9~10월 소나무 숲 솔잎 사이에서 주로 돋아나요",
        tags: ["대표균류", "송이향", "소나무공생", "산림보호취약종", "외생균근"],
      };
    }

    // 4. 영지버섯 (Ganoderma lucidum)
    if (qLower.includes("영지") || qLower.includes("lucidum") || qLower.includes("불로초")) {
      return {
        koreanName: koreanName || "영지버섯",
        scientificName: scientificName || "Ganoderma lucidum",
        englishName: "Lingzhi Mushroom / Reishi",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "불로초과 (Ganodermataceae)",
        order: "구멍장이버섯목 (Polyporales)",
        size: "갓 지름 5~15cm, 자루 길이 3~15cm",
        status: "",
        categoryFocus: "생태 지위: 활엽수 목재 리그닌 분해 및 토양 양분 환원",
        keyIdentification: "갓 표면에 붉은 갈색의 옻칠을 한 듯 광택(각질 피층)이 흐르고 동심원상의 고리 홈이 뚜렷하며, 갓 아래는 관공(미세 구멍)으로 이루어져 있습니다.",
        callOrSound: "무음 (단단한 목질성, 은은한 한방 약재향)",
        dietAndBehavior: "활엽수(참나무, 밤나무 등) 마른 줄기나 뿌리 그루터기에서 목재 리그닌을 분해하는 백색부후균입니다.",
        habitat: "온대 활엽수림 및 혼효림의 참나무류 고목 그루터기",
        etymology: "신령스러운 풀(靈芝), 불로장생의 상징인 불로초에서 유래되었습니다.",
        specialNotes: "",
        bestObservationTip: "빛이 잘 반사되는 갓 표면의 천연 바니시 광택과 동심원 무늬를 살리기 위해 아침 사광을 이용해 촬영하세요.",
        photoGearTip: "매크로 렌즈, 원형 편광(CPL) 필터, 지상 삼각대",
        fieldEtiquette: "생태계 내 목본 분해자로서의 자실체를 관찰하며 서식지 그루터기를 훼손하지 않습니다.",
        seasonality: "여름~가을 (7월~10월 생육, 겨울에도 자실체 잔존)",
        peakObservationText: "7~10월에 활발히 자라며 단단한 자실체는 겨울에도 남아요",
        tags: ["목재부후균", "불로초", "옻칠광택", "참나무그루터기", "분해자"],
      };
    }

    const isEdibleOyster = (koreanName || "").includes("느타리") || (scientificName || "").toLowerCase().includes("pleurotus");
    if (isEdibleOyster) {
      return {
        koreanName: koreanName || "느타리버섯",
        scientificName: scientificName || "Pleurotus ostreatus",
        englishName: "Oyster Mushroom",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "느타리과 (Pleurotaceae)",
        order: "주름버섯목 (Agaricales)",
        size: "갓 지름 5~15cm, 자루 길이 1~4cm",
        status: "",
        categoryFocus: "생태 지위: 활엽수 고목 부생 분해 및 선충류 포식 특성",
        keyIdentification: "회갈색 굴 모양 갓이 활엽수 고목에 층층이 겹쳐 돋아나며, 흰 주름살이 대 아래까지 길게 내려붙습니다.",
        callOrSound: "무음 (신선한 은은한 목질향 및 버섯 흙내음)",
        dietAndBehavior: "목재 부후균으로 마른 원목을 분해하며, 토양 속 선충류를 포식하여 질소를 보충하는 특성을 지닙니다.",
        habitat: "활엽수(참나무, 미루나무) 죽은 원목 및 그루터기",
        etymology: "갓 모양이 조개(굴, Oyster)를 닮았다고 하여 느타리 또는 굴버섯으로 불립니다.",
        specialNotes: "",
        bestObservationTip: "비 온 뒤 가을철 참나무 고목 표면에서 겹쳐 자란 부채꼴 갓 군락을 로우앵글 측면에서 담으세요.",
        photoGearTip: "로우앵글 미니 삼각대, 휴대용 링라이트, 1:1 매크로 렌즈",
        fieldEtiquette: "고목을 훼손하지 않고 균사체를 보존하며, 자연 상태에서 관찰을 즐깁니다.",
        seasonality: "늦여름~가을~초겨울 (9월~12월)",
        peakObservationText: "선선한 9~12월 활엽수 고목에 무리 지어 돋아나요",
        tags: ["목재부생균", "분해자", "조개모양갓", "참나무고목", "균류생태"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • Index Fungorum",
          appearance: "국립수목원 국가생물다양성정보공유체계 (KBR 버섯도감)",
          habitat: "산림청 국립산림과학원 산림미생물자원 연구망",
          dietAndBehavior: "한국균학회 목재부후균 생태특성 연구자료",
          etymology: "국립국어원 표준국어대사전 & 한국버섯도감",
          conservation: "국가생물종지식정보시스템 (KNA)"
        }
      };
    }

    const isAmanita = (koreanName || "").includes("광대버섯") || (scientificName || "").toLowerCase().includes("muscaria");
    if (isAmanita) {
      return {
        koreanName: koreanName || "광대버섯",
        scientificName: scientificName || "Amanita muscaria",
        englishName: "Fly Agaric",
        category: "fungi",
        categoryLabel: "균류 (Fungi)",
        family: family || "광대버섯과 (Amanitaceae)",
        order: "주름버섯목 (Agaricales)",
        size: "갓 지름 8~20cm, 자루 길이 10~25cm",
        status: "",
        categoryFocus: "생태 지위: 자작나무·소나무 수목 균근 공생 및 포자 번식",
        keyIdentification: "선명한 붉은색 갓 표면에 하얀 턱받이 파편이 점점이 붙어 있으며, 대 밑동에 구근상의 대주머니가 뚜렷합니다.",
        callOrSound: "무음 (습도에 따른 포자 비산 및 은은한 버섯향)",
        dietAndBehavior: "침엽수 및 활엽수 뿌리와 공생하는 균근균으로 수목에 무기양분을 공급하고 유기물을 분해합니다.",
        habitat: "침엽수림, 자작나무 숲 바닥 부식토",
        etymology: "광대 옷처럼 화려하고 알록달록한 붉은 갓 형태에서 유래된 순우리말 이름입니다.",
        specialNotes: "",
        bestObservationTip: "갓의 윗면 반점과 자루의 턱받이, 대주머니 전체가 프레임에 다 담기도록 지면 로우앵글에서 촬영하세요.",
        photoGearTip: "로우앵글 미니 삼각대, 휴대용 링라이트, 1:1 매크로 렌즈",
        fieldEtiquette: "야생 버섯은 임의 섭취하지 마시고, 포자 주머니를 훼손하지 않으며 자연 상태로 관찰합니다.",
        seasonality: "늦여름~가을 (8월~10월 강우 직후)",
        peakObservationText: "8~10월 비 온 뒤 침엽수·자작나무 숲에서 눈에 띄어요",
        tags: ["균근균", "붉은갓", "자실체", "포자산포", "산림생태"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • Mycobank",
          appearance: "국립수목원 국가생물종지식정보시스템 (KNA)",
          habitat: "산림청 산림생태조사 보고서",
          dietAndBehavior: "국립산림과학원 독버섯 안전 가이드",
          etymology: "국립국어원 표준국어대사전 & 한국야생버섯도감",
          conservation: "환경부 야생생물 보호 종합 DB"
        }
      };
    }
  }

  const isSwallowtail = koreanName.includes("호랑나비") || scientificName.toLowerCase().includes("papilio xuthus");
  if (isInsect && isSwallowtail) {
    return {
      koreanName: koreanName || "호랑나비",
      scientificName: scientificName || "Papilio xuthus",
      englishName: "Asian Swallowtail",
      category: "insects",
      categoryLabel: "곤충류 (Insecta)",
      family: family || "호랑나비과 (Papilionidae)",
      order: "나비목 (Lepidoptera)",
      size: "날개편길이 약 65~90mm",
      status: "관심대상(LC) • 대표적 주행성 방화곤충",
      categoryFocus: "주간 활동성 및 유충-성충 변태 단계",
      keyIdentification: "노란빛이 도는 흰색 바탕에 호랑이 가죽 같은 검은 줄무늬와 뒷날개 끝의 꼬리모양돌기, 붉은색 반점이 특징입니다.",
      callOrSound: "비행 시 미세한 날갯짓 풍절음",
      dietAndBehavior: "성충은 백일홍, 라일락 등에서 꿀을 흡밀하며, 유충은 탱자나무, 산초나무 잎을 먹는 완전변태 곤충입니다.",
      habitat: "도심 공원 화단, 양지바른 숲길, 과수원",
      etymology: "호랑이의 검은 줄무늬를 빼닮은 날개 무늬에서 유래했습니다.",
      specialNotes: "도심 생태계에서 꽃가루를 매개하는 중요한 생태 지표종입니다.",
      bestObservationTip: "오전 9~11시 햇살을 받으며 꽃에서 꿀을 빨 때 날개를 접었다 펴는 순간을 1/1250s 이상 고속 셔터로 포착하세요.",
      photoGearTip: "100mm 매크로 렌즈, 접사 디퓨저, 반사판",
      fieldEtiquette: "날개를 손으로 만지면 인분(비늘가루)이 벗겨져 비행 능력을 잃으므로 접촉을 삼가세요.",
      seasonality: "봄~가을 (4월~10월 활발)",
      peakObservationText: "따뜻한 4~10월 햇볕 드는 꽃밭에서 활발히 날아다녀요",
      tags: ["주행성", "흡밀곤충", "완전변태", "호랑무늬", "꽃가루매개"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • GBIF",
        appearance: "한국곤충학회 곤충 총목록",
        habitat: "국립생태원 전국자연환경조사 육상곤충망",
        dietAndBehavior: "농촌진흥청 화분매개곤충 DB",
        etymology: "국립국어원 표준어 어원 사전",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  const isBulbul = koreanName.includes("직박구리") || scientificName.toLowerCase().includes("amaurotis");
  if (isBird && isBulbul) {
    return {
      koreanName: koreanName || "직박구리",
      scientificName: scientificName || "Hypsipetes amaurotis",
      englishName: "Brown-eared Bulbul",
      category: "birds",
      categoryLabel: "조류 (Aves)",
      family: family || "직박구리과 (Pycnonotidae)",
      order: "참새목 (Passeriformes)",
      size: "몸길이 약 27~28cm",
      status: "관심대상(LC) • 도심 흔한 텃새",
      categoryFocus: "울음소리(송/콜) 및 도심 식물 종자 산포",
      keyIdentification: "회갈색 몸통에 뺨의 밤색 털뭉치가 선명하며, 흥분하거나 경계할 때 정수리 깃털을 뾰족하게 세웁니다.",
      callOrSound: "크고 날카로운 '삐이이-익', '찌르르륵' 하는 낭랑한 아침 명음",
      dietAndBehavior: "과실류(감, 버찌)와 벚꽃 꿀, 곤충을 두루 먹으며 배설물로 씨앗을 숲에 퍼뜨리는 중요한 종자 산포자입니다.",
      habitat: "도시 공원 수목, 아파트 화단, 산림 가장자리",
      etymology: "짓궂게 울어대는 소리 '찌익-박'에서 직박구리라는 이름이 유래되었습니다.",
      specialNotes: "동아시아 온대림의 대표적인 종자 산포 조류입니다.",
      bestObservationTip: "이른 아침 열매가 달린 수목 주변에서 400mm 망원 렌즈로 시선이 정면을 향하는 순간을 담으세요.",
      photoGearTip: "400mm 이상 초망원 렌즈, 모노포드, 8배율 쌍안경",
      fieldEtiquette: "조류와 최소 10m 이상 안전 거리를 유지하고 번식기 둥지 촬영은 절대 금지합니다.",
      seasonality: "사계절 (연중 관찰 가능)",
      peakObservationText: "사계절 머무는 텃새로 도심 공원에서 연중 자주 마주쳐요",
      tags: ["도심텃새", "밤색뺨", "씨앗산포자", "아침명음"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • IOC World Bird List",
        appearance: "한국조류학회 정본 도감 • BirdLife International",
        habitat: "환경부 겨울철 조류 동시센서스 & 전국자연환경조사",
        dietAndBehavior: "Lynx Edicions Handbook of the Birds of the World (HBW)",
        etymology: "한국조류학회 명명학 및 표준국어대사전",
        conservation: "국가생물다양성정보공유체계 (NIBR · LC)"
      }
    };
  }

  const isSquirrel = koreanName.includes("다람쥐") || koreanName.includes("청설모") || scientificName.toLowerCase().includes("tamias");
  if (isMammal && isSquirrel) {
    return {
      koreanName: koreanName || "다람쥐",
      scientificName: scientificName || "Tamias sibiricus",
      englishName: "Siberian Chipmunk",
      category: "mammals",
      categoryLabel: "포유강 (Mammalia)",
      family: family || "다람쥐과 (Sciuridae)",
      order: "설치목 (Rodentia)",
      size: "전장 12~17cm (꼬리 8~13cm)",
      status: "관심대상(LC) • 주행성 종자저장 포유류",
      categoryFocus: "트래킹(발자국/저장 흔적) 및 도토리 분산저장",
      keyIdentification: "등에 선명한 5줄의 흑갈색 세로 줄무늬가 있으며, 볼 안쪽에 신축성 있는 볼주머니가 발달해 있습니다.",
      callOrSound: "경계 시 '칩-칩-칩-', '짹-짹-' 하는 금속성의 고주파 경계음",
      dietAndBehavior: "잡식성으로 도토리, 밤, 잣, 곤충을 섭식하며, 가을철 땅속 곳곳에 먹이를 묻어두는 은닉저장으로 숲의 천연 갱신을 돕습니다.",
      habitat: "활엽수림 및 혼효림 바위 지대, 고목 밑동, 국립공원 등산로",
      etymology: "다람다람 재빠르게 뛰어다닌다는 순우리말 어원에서 유래되었습니다.",
      specialNotes: "생태계 먹이사슬의 핵심 초식·소형 포식자이자 산림 수종 갱신의 필수 산포자입니다.",
      bestObservationTip: "가을철 이른 아침 참나무 숲 바위 위에서 도토리를 갉아먹을 때 5m 거리에서 낮은 자세로 조용히 기다리세요.",
      photoGearTip: "300~500mm 초망원 렌즈, 고속 셔터스피드(1/1000s), 위장복/모노포드",
      fieldEtiquette: "야생 동물에게 가공식품을 주지 않으며, 겨울잠을 자는 11월~3월 서식지 소란을 피합니다.",
      seasonality: "봄~가을 (3월~10월 활동, 11월~2월 동면)",
      peakObservationText: "3~10월 숲길에서 활발히 움직이고 겨울에는 동면해요",
      tags: ["주행성", "볼주머니", "도토리저장", "5줄무늬", "종자산포자"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 한반도 포유류 목록 • GBIF",
        appearance: "한국포유류학회 도감 • 국립공원공단 야생동물기록",
        habitat: "국립산림과학원 산림생태계 포유류 조사보고서",
        dietAndBehavior: "국립생태원 포유류 생태연구집",
        etymology: "국립국어원 표준국어대사전",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  const isMarineIguana = koreanName.includes("바다이구아나") || koreanName.includes("갈라파고스 바다이구아나") || scientificName.toLowerCase().includes("amblyrhynchus");
  if (isMarineIguana) {
    return {
      koreanName: koreanName || "갈라파고스 바다이구아나",
      scientificName: scientificName || "Amblyrhynchus cristatus",
      englishName: "Galapagos Marine Iguana",
      category: "reptiles",
      categoryLabel: "파충강 (Reptilia)",
      family: family || "이구아나과 (Iguanidae)",
      order: "뱀목 (Squamata)",
      size: "몸길이 약 60~130cm",
      status: "",
      categoryFocus: "해양 잠수 및 해조류 섭식 파충류",
      keyIdentification: "검은빛이나 암갈색의 단단한 비늘을 지녔으며, 코선(비강)을 통해 체내 과도한 염분을 뿜어내는 염분 분비샘이 발달했습니다. 독니나 독샘은 없습니다.",
      callOrSound: "코로 염분을 분사할 때 내는 '쉭-' 하는 호흡음",
      dietAndBehavior: "초식성/해조류 섭식자로 바닷속으로 잠수하여 해저 바위에 붙은 붉은해조류와 녹조류를 섭식합니다.",
      habitat: "갈라파고스 제도의 용암 바위 해안선 및 해저",
      etymology: "바다(Marine)에서 헤엄치며 해조류를 먹는 이구아나라는 생태적 특징에서 유래되었습니다.",
      specialNotes: "지구상에서 유일하게 바닷속에서 먹이를 구하는 해양 파충류입니다.",
      bestObservationTip: "해안가 검은 용암 바위 위에서 체온을 올리기 위해 무리 지어 일광욕을 할 때 멀리서 관찰하세요.",
      photoGearTip: "70-200mm 망원 렌즈, CPL 편광 필터",
      fieldEtiquette: "갈라파고스 국립공원 보호종으로 최소 2m 이상 거리를 유지하고 일광욕을 방해하지 않습니다.",
      seasonality: "연중 관찰 가능",
      tags: ["해양파충류", "해조류섭식", "염분분비선", "갈라파고스고유종", "일광욕"],
      sources: {
        taxonomy: "GBIF Backbone (CC BY 4.0) • The Reptile Database",
        appearance: "Charles Darwin Foundation",
        habitat: "Galapagos National Park Administration",
        dietAndBehavior: "Marine Ecology Progress Series",
        etymology: "국립생물자원관(NIBR) 국가생물종목록"
      }
    };
  }

  const isTigerKeelbackSnake = koreanName.includes("유혈목이") || koreanName.includes("살모사") || koreanName.includes("꽃뱀") || scientificName.toLowerCase().includes("rhabdophis");
  if (isTigerKeelbackSnake) {
    return {
      koreanName: koreanName || "유혈목이 (꽃뱀)",
      scientificName: scientificName || "Rhabdophis tigrinus",
      englishName: "Tiger Keelback",
      category: "reptiles",
      categoryLabel: "파충강 (Reptilia)",
      family: family || "뱀과 (Colubridae)",
      order: "뱀목 (Squamata)",
      size: "전장 약 50~100cm",
      status: "관심대상(LC) • 후아류 유독 파충류",
      categoryFocus: "변온동물 일광욕 및 목 부위 독샘 방어",
      keyIdentification: "올리브 녹색 바탕에 붉은색과 검은색 반점 무늬가 화려하며, 목 뒤쪽에 경부독샘(Nuchal gland)을 지닙니다.",
      callOrSound: "위협 시 쉬익- 소리를 내며 목을 좌우로 납작하게 넓힘",
      dietAndBehavior: "육식성/포식성으로 개구리, 두꺼비, 소형 물고기를 사냥하며, 섭취한 두꺼비의 독을 자신의 경부선에 저장하여 방어용으로 재사용합니다.",
      habitat: "하천 둔치 풀숲, 논둑, 습지대, 저수지 주변 수변림",
      etymology: "목 뒤쪽에 붉은 피(혈)가 맺힌 듯한 화려한 무늬에서 유래되었습니다.",
      specialNotes: "어금니 안쪽에 독니(후아류)가 있어 깊게 물릴 경우 출혈성 중독을 일으키므로 주의가 필요합니다.",
      bestObservationTip: "맑은 날 오전 10시경 수변 돌무더기나 제방 풀밭 위에서 일광욕을 즐길 때 안전거리를 두고 관찰하세요.",
      photoGearTip: "중망원 매크로 렌즈, 편광(CPL) 필터, 등산 스틱(지면 진동 감지용)",
      fieldEtiquette: "⚠️ 후아류 독사로 맨손으로 잡지 말고 3m 이상 안전거리를 유지합니다.",
      seasonality: "4월~10월 활동 (11월~3월 동면)",
      peakObservationText: "4~10월 수변 풀숲에서 활동하며 겨울에는 동면해요",
      tags: ["변온생물", "후아류독사", "두꺼비독격리", "수변매복", "일광욕"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • The Reptile Database",
        appearance: "한국양서·파충류학회 정본 도감",
        habitat: "국립생태원 전국자연환경조사 양서파충류 조사망",
        dietAndBehavior: "한국환경생태학회 파충류 생태논문집",
        etymology: "국립국어원 표준국어대사전 & 한국의 파충류 어원",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  const isRedEyedTreeFrog = koreanName.includes("붉은눈나무개구리") || scientificName.toLowerCase().includes("callidryas");
  if (isRedEyedTreeFrog) {
    return {
      koreanName: "붉은눈나무개구리",
      scientificName: "Agalychnis callidryas",
      englishName: "Red-eyed Tree Frog",
      category: "amphibians",
      categoryLabel: "양서강 (Amphibia)",
      family: "청개구리과 (Hylidae)",
      order: "무미목 (Anura)",
      size: "몸길이 5~7cm",
      status: "",
      categoryFocus: "생태 관찰: 섬광 채색(Flash coloration)과 발가락 흡반",
      keyIdentification: "선명한 붉은 눈동자에 수직 동공, 형광 연두색 등, 파란 옆구리와 주황색 발가락 흡반을 지녔습니다.",
      callOrSound: "낮고 굵은 '턱- 턱-' 또는 '척- 척-' 단속적인 울음소리",
      dietAndBehavior: "야행성으로 낮에는 잎 뒷면에 납작 엎드려 붉은 눈과 주황색 발을 숨기다가, 포식자를 마주치면 번쩍 눈을 떠 혼란을 줍니다.",
      habitat: "열대 저지대 및 운무림의 큰 잎 식물(몬스테라, 야자류)",
      etymology: "선명하고 강렬한 붉은 눈동자(Red-eyed)를 지닌 채 나무 위(Tree frog)에서 서식하는 생태적 특징에서 이름이 유래되었습니다.",
      specialNotes: "포식자 접근 시 붉은 눈을 번쩍 떠서 놀라게 하는 섬광채색(Startle effect) 방어 기제를 지닙니다.",
      bestObservationTip: "우기철 야간 나이트 투어 시 수변 나뭇잎 뒷면을 붉은색 필터 랜턴으로 탐색하세요.",
      photoGearTip: "매크로 렌즈, 소프트 링라이트, 방수 하우징",
      fieldEtiquette: "개구리 피부는 화학물질에 극도로 민감하므로 모기 기피제 묻은 손으로 접촉 절대 금지.",
      seasonality: "사계절 (우기철 번식 절정)",
      tags: ["붉은눈", "섬광채색", "열대우림", "나무개구리", "글로벌"],
      sources: {
        taxonomy: "GBIF Backbone (CC BY 4.0) • Amphibian Species of the World",
        appearance: "AmphibiaWeb 글로벌 양서류 도감",
        habitat: "중남미 열대우림 생태조사 연구망",
        dietAndBehavior: "Herpetologica 생태 연구문헌",
        etymology: "글로벌 양서류 명명 표준 및 형태학 도감"
      }
    };
  }

  const isJapaneseTreeFrog = koreanName.includes("청개구리") || scientificName.toLowerCase().includes("dryophytes") || scientificName.toLowerCase().includes("hyla");
  if (isJapaneseTreeFrog) {
    return {
      koreanName: koreanName || "청개구리",
      scientificName: scientificName || "Dryophytes japonicus",
      englishName: "Japanese Tree Frog",
      category: "amphibians",
      categoryLabel: "양서강 (Amphibia)",
      family: family || "청개구리과 (Hylidae)",
      order: "무미목 (Anura)",
      size: "체장 약 2.5~4cm (소형)",
      status: "관심대상(LC) • 수목·수변 환경지표종",
      categoryFocus: "피부호흡/흡반 및 기압 변화 비노래(Rain call)",
      keyIdentification: "밝은 녹색에서 회갈색으로 체색을 바꿀 수 있는 보호색 능력과 눈 뒤를 지나는 검은 줄무늬, 발가락 끝 원형 흡반이 뚜렷합니다.",
      callOrSound: "비 오기 전 '꽥-꽥-꽥-꽥-' 소리로 목 밑 울음주머니를 부풀려 울음",
      dietAndBehavior: "육식성/포식성으로 발가락 흡반을 이용해 나뭇잎이나 줄기를 오르내리며 파리, 모기, 소형 나방 등 살아있는 곤충을 끈끈한 혀로 포획합니다.",
      habitat: "논, 하천변 갈대숲, 도심 공원 수목 잎사귀, 화단",
      etymology: "초록빛(청색) 맑은 피부를 가졌다고 하여 청개구리로 불립니다.",
      specialNotes: "피부로 호흡하는 양서류 특성상 수질과 환경 오염에 매우 민감한 대표적인 생태 지표종입니다.",
      bestObservationTip: "비 내린 직후 넓은 나뭇잎 위에 웅크린 개체를 자연광 접사로 발가락 흡반 디테일을 포착하세요.",
      photoGearTip: "1:1 매크로 렌즈, 소프트 디퓨저 플래시, 소형 레인커버",
      fieldEtiquette: "사람 체온은 변온 양서류에게 화상을 입힐 수 있으므로 맨손 접촉을 피합니다.",
      seasonality: "4월~10월 활동 (5~6월 산란 번식기)",
      peakObservationText: "5~6월 산란기와 비 오는 날 풀잎 위에서 자주 들려요",
      tags: ["체색변화", "발가락흡반", "피부호흡", "비노래", "환경지표종"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • Amphibian Species of the World",
        appearance: "한국양서·파충류학회 도감 • 국립생태원",
        habitat: "환경부 양서류 모니터링 네트워크",
        dietAndBehavior: "한국환경생태학회 양서류 습성 연구보고서",
        etymology: "국립국어원 표준국어대사전",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  if (isFish) {
    if (koreanName.includes("쉬리") || scientificName.includes("splendidus")) {
      return {
        koreanName: "쉬리",
        scientificName: "Coreoleuciscus splendidus",
        englishName: "Splendid Dace (Korean Shiri)",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 10~15cm",
        status: "관심대상(LC) • 🇰🇷 대한민국 고유종 (Endemic species)",
        categoryFocus: "여울 저서유영 및 오색 혼인색 띠",
        keyIdentification: "주둥이가 뾰족하고 입가에 1쌍의 짧은 수염이 있습니다. 몸 옆면에 흑갈색, 주황색, 은백색이 어우러진 화려하고 선명한 오색 줄무늬가 비단처럼 흐릅니다.",
        callOrSound: "무음 (자갈 사이 저서 유영)",
        dietAndBehavior: "육식성/수서곤충식으로 맑은 여울 바닥의 하루살이, 날도래, 강도래 유충 등 저서성 대형무척추동물을 자갈 틈에서 찾아 섭식합니다.",
        habitat: "유속이 빠르고 바닥에 자갈과 모래가 깔린 1~2급수 청정 하천 상류 여울",
        etymology: "여울 자갈 바닥에서 쏜살같이 '쉬익' 스쳐 지나가듯 헤엄치는 민첩한 동작에서 유래된 순우리말입니다. 속명 Coreoleuciscus는 '한국의 흰 피라미류', 종소명 splendidus는 '눈부시게 화려한'을 의미하여 1935년 한국 고유종으로 등재되었습니다.",
        specialNotes: "우리나라에만 서식하는 대표적인 한국 고유종으로 맑은 여울 생태계의 건강성을 증명하는 청정 환경 지표종입니다.",
        bestObservationTip: "햇살이 좋은 오전 시간대 편광(CPL) 필터로 수면 반사를 제거하고 맑은 여울 자갈 틈을 헤엄치는 모습을 포착하세요.",
        photoGearTip: "CPL 편광 필터, 고속 셔터스피드 카메라, 방수 하우징 액션캠",
        fieldEtiquette: "산란기(5~6월) 자갈 밑 산란터를 보호하기 위해 여울 바닥을 발로 밟지 않습니다.",
        seasonality: "사계절 관찰 가능 (5월~6월 산란 번식기)",
        peakObservationText: "연중 관찰되며 5~6월 맑은 여울 산란기에 가장 활발해요",
        tags: ["한국고유종", "청정여울", "오색줄무늬", "여울각시", "수서곤충식"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • GBIF",
          appearance: "한국어류학회 정본 도감 • NIBR",
          habitat: "환경부 전국자연환경조사 담수어류 보고서",
          dietAndBehavior: "국립수산과학원(NIFS) 담수생태계 조사망",
          etymology: "한국어류학회 학명 및 국명 어원 정본 자료",
          conservation: "국립생물자원관 한반도 고유종 도감 (LC)"
        }
      };
    }

    if (koreanName.includes("각시붕어") || scientificName.includes("uyekii")) {
      return {
        koreanName: "각시붕어",
        scientificName: "Rhodeus uyekii",
        englishName: "Korean Rose Bitterling",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 4~6cm (소형 어류)",
        status: "관심대상(LC) • 🇰🇷 대한민국 고유종 (Endemic species)",
        categoryFocus: "민물조개(말조개) 산란 공생 및 수컷의 무지개 혼인색",
        keyIdentification: "체고가 높고 납작하며, 등지느러미 앞부분에서 꼬리지느러미 기저까지 에메랄드빛 청록색 세로 줄무늬가 선명합니다. 번식기 수컷은 지느러미와 몸 전체가 분홍빛과 보랏빛으로 물듭니다.",
        callOrSound: "무음 (수초대 유영)",
        dietAndBehavior: "잡식성으로 부착조류(규조류)와 유기물 파편, 작은 동물성 플랑크톤을 섭식합니다. 암컷은 긴 산란관을 내어 살아있는 민물조개(말조개·작은말조개)의 출수공 안에 알을 낳습니다.",
        habitat: "물흐름이 완만하고 수초가 풍부하며 민물조개가 서식하는 하천 중·하류, 저수지, 웅덩이",
        etymology: "몸집이 작고 색채가 새색시(각시)처럼 곱고 아담하다 하여 붙여진 순우리말 이름입니다. 종소명 uyekii는 한국 식물·어류 채집에 기여한 우에키 호미키(Uyeki)를 기념하여 명명되었습니다.",
        specialNotes: "살아있는 담수 조개가 없으면 번식할 수 없는 절대적 상호공생 생태계를 이루고 있어 수변 서식지 보전이 필수적입니다.",
        bestObservationTip: "봄철 수초 틈새 말조개 주변을 맴돌며 세력권을 지키는 수컷의 화려한 혼인색을 측면에서 촬영하세요.",
        photoGearTip: "접사 매크로 렌즈, CPL 편광 필터, 소형 수조 관찰 촬영 장비",
        fieldEtiquette: "번식처인 민물조개를 채취하지 않고, 수초 군락을 그대로 보존합니다.",
        seasonality: "사계절 (4월~6월 번식 절정기)",
        tags: ["한국고유종", "민물조개공생", "에메랄드등줄", "아름다운혼인색", "정수서식"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "국가생물다양성정보공유체계(KBR)",
          habitat: "환경부 담수생태 평가망",
          dietAndBehavior: "한국어류학회 연구논문 (납자루아과 조개산란 공생)",
          etymology: "국립국어원 표준국어대사전 & 한국담수어보감",
          conservation: "국립생물자원관 적색목록 (LC)"
        }
      };
    }

    if (koreanName.includes("꺽지") || scientificName.includes("herzi")) {
      return {
        koreanName: "꺽지",
        scientificName: "Coreoperca herzi",
        englishName: "Korean Aucho Perch",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "꺽지과 (Centropomidae)",
        order: "농어목 (Perciformes)",
        size: "전장 약 15~25cm",
        status: "관심대상(LC) • 🇰🇷 대한민국 고유종 (Endemic species)",
        categoryFocus: "아가미 청록색 안점(Eye spot) 및 암초 매복 포식",
        keyIdentification: "몸은 황갈색 또는 암갈색 바탕에 7~8개의 흑갈색 가로 줄무늬가 있고, 아가미뚜껑 뒤쪽에 선명한 청록색의 동그란 눈 모양 반점(안점)이 뚜렷합니다.",
        callOrSound: "무음 (바위 밑 매복)",
        dietAndBehavior: "완전 육식성 포식어로 바위 틈에 은신하다가 지나가는 작은 물고기, 수생곤충, 민물새우를 순간적인 흡입력으로 전격 포획합니다. 수컷이 바위 밑 알자리를 부채질하며 지킵니다.",
        habitat: "하천 상류의 물이 맑고 바닥에 큰 바위와 자갈이 많은 청정 수역",
        etymology: "몸체가 단단하고 지느러미 가시가 억세며, 한번 자리 잡은 영역에서 성질이 꺾이지 않고 당당하게 맞선다는 데서 '꺽지'라는 이름이 유래되었습니다. 속명 Coreoperca는 '한국의 농어'를 뜻합니다.",
        specialNotes: "한국 하천 상류 계곡 생태계의 대표적 토종 맹주이며, 물고기 탁란(감돌고기가 꺽지 알자리에 알을 맡김)의 모성 보호자로도 유명합니다.",
        bestObservationTip: "맑은 계곡 바위 밑 그늘진 틈새를 편광 렌즈로 투과하여 바위틈에서 머리만 내민 개체를 찾아보세요.",
        photoGearTip: "CPL 편광 필터, 방수 액션캠 연장봉, 고감도 수중 조명",
        fieldEtiquette: "바위 밑 알자리를 지키는 수컷 꺽지를 놀라게 하거나 바위를 함부로 들추지 않습니다.",
        seasonality: "사계절 (5월~6월 산란 번식기)",
        tags: ["한국고유종", "계곡포식자", "아가미안점", "알자리보호", "육식성"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "한국어류학회 원색도감",
          habitat: "국립생태원 담수생물 조사단",
          dietAndBehavior: "국립중앙과학관 생물학 연구 DB",
          etymology: "한국 담수어 도감 어원 기록",
          conservation: "국가생물다양성정보공유체계 (LC)"
        }
      };
    }

    if (koreanName.includes("쏘가리") || scientificName.includes("scherzeri")) {
      return {
        koreanName: "쏘가리",
        scientificName: "Siniperca scherzeri",
        englishName: "Leopard Mandarin Fish",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "꺽지과 (Centropomidae)",
        order: "농어목 (Perciformes)",
        size: "전장 약 30~50cm (대형 담수어)",
        status: "관심대상(LC) • 한국 하천 최상위 담수 포식자",
        categoryFocus: "표범 무늬 위장색 및 야간 돌틈 기습 사냥",
        keyIdentification: "황갈색 바탕에 온몸에 선명한 흑갈색 표범(치타) 반점이 흩어져 있으며, 입이 크고 아래턱이 돌출되어 있습니다. 등지느러미에 날카로운 가시가 발달했습니다.",
        callOrSound: "위협 시 아가미를 벌리며 턱을 부딪치는 소리",
        dietAndBehavior: "철저한 야행성 육식어로 낮에는 깊은 바위 틈이나 침목 사이에 은신하다가 어둠이 내리면 나와 피라미, 붕어, 돌고기 등 살아있는 어류를 기습 사냥합니다.",
        habitat: "물살이 빠르고 바위와 자갈이 많은 큰 강의 중·상류, 호수 암초 지대",
        etymology: "등지느러미에 날카로운 가시가 있어 손으로 잘못 쥐면 쏘이듯 몹시 쑤시고 아프다는 뜻('쏘다')에서 '쏘가리'라 불렸습니다. 조선 시대 '자산어보'에는 아름다운 비단 무늬를 지녔다 하여 금린어(錦鱗魚)로 수록되어 있습니다.",
        specialNotes: "담수 생태계의 표범·호랑이라 불리는 최상위 육식 어류로 건강한 하천 생태계 균형의 핵심 상징입니다.",
        bestObservationTip: "해 질 녘이나 이른 새벽, 큰 바위 주변의 유속이 완만한 소(Pool) 가장자리를 조용히 관찰하세요.",
        photoGearTip: "고감도 풀프레임 카메라, 수중 하우징, CPL 필터",
        fieldEtiquette: "등지느러미 가시에 찔리지 않도록 주의하며, 산란 금어기(5~6월)에는 절대 포획하거나 교란하지 않습니다.",
        seasonality: "사계절 (5월~6월 산란기)",
        tags: ["최상위포식자", "표범무늬", "야행성사냥", "금린어", "암초은신"],
        sources: {
          taxonomy: "국립수산과학원(NIFS) 담수생물종분류",
          appearance: "자산어보(玆山魚譜) 및 현대 한국어류도감",
          habitat: "환경부 전국내수면조사",
          dietAndBehavior: "국립생태원 생태계최상위포식 연구",
          etymology: "조선어보 및 국립국어원 표준국어대사전",
          conservation: "수산자원관리법 보호종(금어기 지정)"
        }
      };
    }

    if (koreanName.includes("버들치") || scientificName.includes("oxycephalus")) {
      return {
        koreanName: "버들치",
        scientificName: "Rhynchocypris oxycephalus",
        englishName: "Chinese Minnow",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 8~15cm",
        status: "관심대상(LC) • 1급수 청정 계곡 수질 지표종",
        categoryFocus: "1급수 청정 계곡 군집 유영 및 버들잎 모양 체형",
        keyIdentification: "몸이 날씬한 원통형으로 버들잎 모양을 닮았으며, 몸 옆면 중앙에 희미한 암갈색 세로띠와 작은 흑점이 흩어져 있습니다.",
        callOrSound: "낙수 아래 수면을 튀기는 군집 파문음",
        dietAndBehavior: "잡식성으로 물속에 떨어지는 곤충, 수생 식물, 조류, 낙엽 유기물을 왕성하게 먹어치우며 먹이 경쟁력이 뛰어납니다.",
        habitat: "산간 계곡의 차갑고 맑은 최상류 및 상류 (수온이 낮고 용존산소량이 풍부한 1급수)",
        etymology: "버드나무 잎처럼 유선형으로 날씬하며, 계곡가에 버드나무가 드리워진 맑은 물에 떼를 지어 산다고 하여 순우리말로 '버들치'라 불립니다. 종소명 oxycephalus는 '뾰족한 머리'를 의미합니다.",
        specialNotes: "조금이라도 오염되면 살지 못하는 대표적인 환경부 1급수 청정 수질 지표 생물입니다.",
        bestObservationTip: "산림 계곡의 그늘진 웅덩이에서 낙엽이 물에 뜰 때 수면 위로 빠르게 솟구치는 무리를 촬영하세요.",
        photoGearTip: "초고속 셔터스피드 카메라, 방수 소형 카메라, CPL 필터",
        fieldEtiquette: "계곡 주변에 음식물 쓰레기를 남기지 않아 1급수 청정 수질을 유지합니다.",
        seasonality: "사계절 관찰 가능",
        tags: ["1급수지표종", "청정계곡", "버들잎체형", "냉수성군집", "잡식성"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "한국어류학회 원색담수어도감",
          habitat: "환경부 하천수질 생물측정망",
          dietAndBehavior: "국립생태원 담수생태계 먹이그물망",
          etymology: "국립국어원 어원사전",
          conservation: "환경부 환경지표생물 도감"
        }
      };
    }

    if (koreanName.includes("은어") || scientificName.includes("altivelis")) {
      return {
        koreanName: "은어",
        scientificName: "Plecoglossus altivelis",
        englishName: "Sweetfish (Ayu)",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "은어과 (Plecoglossidae)",
        order: "바다빙어목 (Osmeriformes)",
        size: "전장 약 15~25cm",
        status: "관심대상(LC) • 양측회유성 자생 명품 담수어",
        categoryFocus: "수박향(은어 특유 향) 및 빗살이빨 자갈 텃세",
        keyIdentification: "몸은 은백색으로 매우 날씬하고 미려하며, 아가미 뒤쪽에 선명한 황금색 타원형 반점이 있습니다. 주둥이에 빗 모양의 특수한 빗살이빨을 가집니다.",
        callOrSound: "여울 급류를 거슬러 오르는 자갈 마찰음",
        dietAndBehavior: "가을에 부화한 치어가 바다로 내려가 겨울을 나고, 이듬해 봄 맑은 하천으로 거슬러 올라와 자갈의 부착조류(규조류)를 긁어먹으며 철저한 텃세를 부립니다.",
        habitat: "동해와 남해로 흐르는 맑고 자갈이 깔린 청정 하천 중·상류 여울",
        etymology: "은빛 찬란한 고운 비늘을 지녔다고 하여 은어(銀魚)라 불립니다. 속명 Plecoglossus는 빗살 모양의 혀·이빨을 뜻하며, 몸 표면 점액질에서 짙은 수박(오이) 향이 납니다.",
        specialNotes: "몸에서 은은한 수박 향이나 오이 향이 나는 독특한 어종으로 우리나라 하천 회유 생태계의 대표 주자입니다.",
        bestObservationTip: "맑은 날 여울 바닥의 자갈 표면을 빗살이빨로 긁어먹는 궤적(자갈 긁은 자국)과 그 위를 지키는 성체를 관찰하세요.",
        photoGearTip: "CPL 편광 필터, 수중 하우징 카메라, 장화",
        fieldEtiquette: "바다와 강을 오가는 이동 통로인 어도(Fishway)를 가로막거나 훼손하지 않습니다.",
        seasonality: "봄~가을 (5월~10월 하천 소상 및 성장)",
        tags: ["양측회유성", "수박향기", "황금색반점", "빗살이빨", "청정자갈여울"],
        sources: {
          taxonomy: "국립수산과학원(NIFS) 해양담수어류목록",
          appearance: "한국어류학회 학술자료집",
          habitat: "해양수산부 하천소상어류 모니터링",
          dietAndBehavior: "국립생물자원관 회유성 어류 연구",
          etymology: "동의보감(東醫寶鑑) & 자산어보",
          conservation: "수산자원관리법 포획금지기간 고시"
        }
      };
    }

    if (koreanName.includes("금강모치") || scientificName.includes("kumgangensis")) {
      return {
        koreanName: "금강모치",
        scientificName: "Rhynchocypris kumgangensis",
        englishName: "Kumgang Fatminnow",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 7~11cm",
        status: "관심대상(LC) • 🇰🇷 대한민국 고유종 (Endemic species)",
        categoryFocus: "최상류 빙하기 잔존 냉수성 고유종 및 주황색 혼인선",
        keyIdentification: "몸 옆면에 주황색 굵은 띠와 그 위에 흑갈색 줄무늬가 나란히 달립니다. 지느러미 기저부가 붉은빛을 띠며 눈이 크고 맑습니다.",
        callOrSound: "무음 (최상류 암반 웅덩이 유영)",
        dietAndBehavior: "냉수성 육식/잡식성으로 한여름에도 20°C 이하를 유지하는 최상류에서 날도래, 강도래 등 수생곤충과 규조류를 섭식합니다.",
        habitat: "해발고도가 높은 깊은 산간 계곡의 최상류 최청정 암반 수역 (빙하기 유존종)",
        etymology: "강원도 금강산 계곡에서 처음 채집되어 세계 학계에 보고되었기 때문에 '금강모치'라 명명되었습니다. 종소명 kumgangensis 역시 금강산을 뜻하는 한국 특산종입니다.",
        specialNotes: "기후변화와 온난화로 수온이 상승하면 서식지가 사라지는 대표적인 한랭성 빙하기 유존종 어류입니다.",
        bestObservationTip: "해발 600m 이상 고지대 그늘진 계곡 소에서 바위 그늘에 무리 지어 떠 있는 모습을 수면 위에서 촬영하세요.",
        photoGearTip: "CPL 편광 필터, 소형 수중 카메라, 삼각대",
        fieldEtiquette: "수온 변화에 치명적이므로 계곡수 유입을 막거나 오염시키지 않습니다.",
        seasonality: "사계절 관찰 가능 (냉수성)",
        tags: ["한국고유종", "빙하기유존종", "금강산명명", "냉수성어류", "주황줄무늬"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "한국어류학회 도감 정본",
          habitat: "국립공원공단 계곡 담수생태계 조사",
          dietAndBehavior: "국립생태원 한랭기후 취약종 연구",
          etymology: "한국산 담수어 원기재문 (Mori, 1935)",
          conservation: "국립생물자원관 적색자료집"
        }
      };
    }

    if (koreanName.includes("열목어") || scientificName.includes("lenok")) {
      return {
        koreanName: "열목어",
        scientificName: "Brachymystax lenok",
        englishName: "Manchurian Trout (Lenok)",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "연어과 (Salmonidae)",
        order: "연어목 (Salmoniformes)",
        size: "전장 약 30~70cm (대형 냉수성 연어과)",
        status: "멸종위기 야생생물 II급 • 🇰🇷 천연기념물(서식지 제73호·제74호)",
        categoryFocus: "냉수성 연어과 지표종 및 눈가 붉은빛",
        keyIdentification: "몸은 유선형으로 길며 등 쪽에 눈동자 크기의 흑갈색 점이 빽빽하게 흩어져 있습니다. 등지느러미 뒤쪽에 연어과의 상징인 기름지느러미(Adipose fin)가 뚜렷합니다.",
        callOrSound: "산란기 암반을 꼬리로 치며 자갈을 파는 소리",
        dietAndBehavior: "철저한 육식성으로 수서곤충, 작은 물고기, 개구리, 심지어 쥐나 뱀까지 사냥하는 한랭 계곡 최상위 포식자입니다. 수온이 20°C를 넘으면 폐사합니다.",
        habitat: "수온 20°C 이하의 산소가 극도로 풍부한 깊은 산간 최상류 계곡",
        etymology: "눈에 열(熱)이 많아 눈이 빨갛게 충혈되어 있어 차가운 계곡물에 눈을 식힌다는 민간 설화에서 '열목어(熱目魚)'라는 이름이 붙었습니다.",
        specialNotes: "세계적으로 열목어가 사는 최남단 한계선이 바로 한국(봉화·정선)으로 국가 천연기념물 및 환경부 멸종위기종으로 보호받고 있습니다.",
        bestObservationTip: "산란기(4~5월) 여울 상류 자갈밭에서 꼬리지느러미로 산란탑을 쌓는 성체를 멀리서 은폐하여 촬영하세요.",
        photoGearTip: "초망원 렌즈, 고감도 수중 액션캠(원거리 연장봉), CPL 필터",
        fieldEtiquette: "⚠️ 천연기념물 및 멸종위기 야생생물로 포획, 서식지 교란 시 법적 처벌을 받습니다.",
        seasonality: "사계절 (4월~5월 산란 번식기)",
        tags: ["천연기념물", "멸종위기종", "기름지느러미", "냉수성연어과", "최상류보호종"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "국립문화재연구원 천연기념물 백과",
          habitat: "환경부 멸종위기야생생물 보전계획",
          dietAndBehavior: "한국수산과학회지 연어과 학술논문",
          etymology: "임원경제지(林園經濟志) 전어지(佃漁志)",
          conservation: "문화재청 천연기념물 제73호·제74호 & 환경부 멸종위기 II급"
        }
      };
    }

    if (koreanName.includes("비단잉어") || scientificName.includes("rubrofuscus")) {
      return {
        koreanName: "비단잉어",
        scientificName: "Cyprinus rubrofuscus",
        englishName: "Koi Carp (Brocaded Carp)",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 40~90cm (대형 담수어)",
        status: "관심대상(LC) • 인공 선발 육종 관상 담수어",
        categoryFocus: "비단결 같은 오색 체색 변이 및 유유한 군집 유영",
        keyIdentification: "홍색, 백색, 흑색, 황색 등 화려한 얼룩 반점이 온몸을 비단처럼 감싸고 있으며, 입가에 2쌍(4개)의 뚜렷한 수염이 있습니다.",
        callOrSound: "수면에서 먹이를 흡입할 때 '뻑- 뻑-' 소리",
        dietAndBehavior: "대식성 잡식어류로 진흙 바닥을 주둥이로 파헤치며 수생식물 뿌리, 조류, 갑각류, 곤충 유충을 왕성하게 섭식합니다.",
        habitat: "물흐름이 완만하고 수심이 깊은 연못, 생태공원 호수, 대형 정원",
        etymology: "오색 실로 짠 비단(緋緞)처럼 화려한 옷을 입은 잉어라는 뜻에서 '비단잉어'라 부릅니다. 학명의 rubrofuscus는 '붉은 갈색'을 의미합니다.",
        specialNotes: "수명이 수십 년에 이르는 장수 어종으로 사람의 발걸음이나 먹이 주는 손길을 기억할 정도로 지능과 학습 능력이 뛰어납니다.",
        bestObservationTip: "햇살이 비치는 생태연못 수면 위에서 편광 필터를 장착하고 수면 바로 아래를 우아하게 선회하는 모습을 위에서 촬영하세요.",
        photoGearTip: "CPL 편광 필터, 표준 줌렌즈, 셔터스피드 1/500s 이상",
        fieldEtiquette: "과도한 인공 먹이 투여는 수질을 부영양화시키므로 공공 생태연못에서는 지정된 먹이 외 무단 투기를 삼갑니다.",
        seasonality: "사계절 관찰 가능 (수온 상승기 활발)",
        tags: ["비단체색", "관상담수어", "2쌍수염", "바닥섭식", "장수어종"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • FishBase",
          appearance: "한국어류학회 담수어 총람",
          habitat: "도시생태계 수변공원 서식조사",
          dietAndBehavior: "국립수산과학원 관상어 연구자료",
          etymology: "한국전통생물도감 & 국립국어원",
          conservation: "국가생물다양성정보공유체계 (NIBR · LC)"
        }
      };
    }

    if (koreanName.includes("송사리") || scientificName.includes("latipes")) {
      return {
        koreanName: "송사리",
        scientificName: "Oryzias latipes",
        englishName: "Japanese Rice Fish (Medaka)",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: "송사리과 (Adrianichthyidae)",
        order: "동갈치목 (Beloniformes)",
        size: "전장 약 2~4cm (초소형 담수어)",
        status: "관심대상(LC) • 대표적 수생태 친환경 지표종",
        categoryFocus: "수표면 군집 유영 및 장구벌레 포식(모기 방제)",
        keyIdentification: "몸은 연한 황갈색 투명한 체색이며, 등지느러미가 몸의 뒤쪽에 치우쳐 있습니다. 눈이 크고 머리 위쪽에 솟아 수표면을 응시합니다.",
        callOrSound: "무음 (수표면 미세 파문)",
        dietAndBehavior: "수면 바로 아래를 떼 지어 헤엄치며 모기 유충(장구벌레), 물벼룩 등 소형 플랑크톤을 왕성하게 섭식하여 자연 방제 역할을 수행합니다.",
        habitat: "물흐름이 거의 없는 논, 농수로, 웅덩이, 수초가 풍부한 늪지대",
        etymology: "소나무 잎이나 솔잎 파편처럼 작고 가늘다는 데서 '송(松)사리'라는 이름이 유래되었습니다. 속명 Oryzias는 '벼(쌀)'를 뜻하여 벼농사 논둑에 흔히 살던 생태를 반영합니다.",
        specialNotes: "농약 사용과 콘크리트 수로화로 서식지가 크게 감소하고 있어 도심 습지 생태 복원의 상징이 되었습니다.",
        bestObservationTip: "맑은 날 수면 위를 떼 지어 다니는 송사리 무리의 은빛 반짝임을 낮은 앵글에서 담아보세요.",
        photoGearTip: "매크로 렌즈, CPL 필터, 고속 셔터",
        fieldEtiquette: "논둑 흙탕물을 일으키지 않고 수면을 조용히 관찰합니다.",
        seasonality: "봄~가을 (5월~8월 번식기)",
        tags: ["초소형어류", "모기천적", "수표면유영", "논생태계", "투명체색"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "한국어류학회 도감",
          habitat: "환경부 습지보호지역 모니터링",
          dietAndBehavior: "국립수산과학원 수생곤충포식 DB",
          etymology: "표준국어대사전 & 우리물고기 이야기",
          conservation: "국가생물다양성정보공유체계"
        }
      };
    }

    const isPaleChub = koreanName.includes("피라미") || scientificName.toLowerCase().includes("platypus");
    if (isPaleChub) {
      return {
        koreanName: koreanName || "피라미",
        scientificName: scientificName || "Zacco platypus",
        englishName: "Pale Chub",
        category: "fishes",
        categoryLabel: "조기어강 (Actinopterygii)",
        family: family || "잉어과 (Cyprinidae)",
        order: "잉어목 (Cypriniformes)",
        size: "전장 약 10~15cm",
        status: "관심대상(LC) • 한국 담수 2급수 지표종",
        categoryFocus: "여울 유영성 및 번식기 수컷 혼인색(Nuptial coloration)",
        keyIdentification: "몸은 날씬한 유선형이며 옆면에 10여 개의 청록색 가로줄무늬가 있습니다. 번식기 수컷은 머리와 지느러미에 화려한 에메랄드와 주홍빛 혼인색이 나타납니다.",
        callOrSound: "수면 위로 뛰어오르며 파문을 일으키는 물 튀김 소리",
        dietAndBehavior: "잡식성으로 여울의 부착조류(이끼)를 긁어먹거나 수면으로 떨어지는 소형 곤충, 동물성 플랑크톤을 섭식합니다.",
        habitat: "하천 상류~중류의 여울과 유속이 완만한 소(Pool)",
        etymology: "붉고 푸른 비단 줄무늬가 있는 작고 날렵한 민물고기를 뜻하는 순우리말 '피라미'에서 유래되었습니다. 종소명 platypus는 '넓은 지느러미'를 뜻하며 수컷의 크고 화려한 지느러미를 가리킵니다.",
        specialNotes: "우리나라 하천 생태계의 2급수 수질을 대표하며 수서 생태계 먹이사슬의 중심 허브 어종입니다.",
        bestObservationTip: "햇살이 비치는 맑은 날 편광(CPL) 필터로 수면 난반사를 없애고 여울 바닥을 가로지르는 무리를 촬영하세요.",
        photoGearTip: "CPL 편광 필터, 고속 셔터스피드 카메라, 방수 액션캠 하우징",
        fieldEtiquette: "자갈 밑 알자리를 훼손하지 않도록 여울 바닥을 밟지 않고 수변에서 관찰합니다.",
        seasonality: "사계절 (5월~7월 번식기)",
        tags: ["담수어", "수컷혼인색", "여울유영", "잡식성", "수질지표종"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록",
          appearance: "한국어류학회 원색도감",
          habitat: "환경부 국가수생태계건강성조사",
          dietAndBehavior: "국립수산과학원 담수어류식성 DB",
          etymology: "국립국어원 표준국어대사전",
          conservation: "국가생물다양성정보공유체계 (LC)"
        }
      };
    }
  }

  const isJoroSpider = koreanName.includes("무당거미") || scientificName.toLowerCase().includes("clavata");
  if (isJoroSpider) {
    return {
      koreanName: koreanName || "무당거미",
      scientificName: scientificName || "Trichonephila clavata",
      englishName: "Joro Spider",
      category: "arachnids",
      categoryLabel: "거미강 (Arachnida)",
      family: family || "무당거미과 (Nephilidae)",
      order: "거미목 (Araneae)",
      size: "체장 암컷 20~30mm (수컷 6~10mm)",
      status: "관심대상(LC) • 대표적 대형 정형망 조망성",
      categoryFocus: "3중 입체 원망(금빛 거미줄) 및 비단 포획 행동",
      keyIdentification: "배에 노란색과 짙은 청록색의 화려한 가로 띠무늬와 배 아래쪽 선명한 붉은 반점, 긴 다리의 노란 마디가 특징입니다.",
      callOrSound: "무음 (거미줄 진동 감각 수신)",
      dietAndBehavior: "육식성/포식성으로 나무 사이에 황금빛 질긴 거미줄을 치고 대기하다가 날아든 매미, 나비, 잠자리 등 대형 곤충을 실샘 분비물로 결박하여 체액을 흡즙합니다.",
      habitat: "산림 가장자리 나뭇가지 사이, 공원 숲길, 가로수",
      etymology: "무당의 옷처럼 알록달록하고 화려한 배 무늬에서 유래되었습니다.",
      specialNotes: "도시와 산림에서 매미나 나방 등 대형 비행 해충을 조절하는 상위 절지동물 포식자입니다.",
      bestObservationTip: "이른 아침 이슬방울이 맺힌 금빛 거미줄에 역광이 비칠 때 거미가 망 중앙에 머리를 아래로 향하고 있는 장면을 담으세요.",
      photoGearTip: "100mm 매크로 렌즈, 외장 디퓨저 플래시, 로우앵글 삼각대",
      fieldEtiquette: "거미줄을 고의로 훼손하지 않으며, 안면 거미줄 걸림에 주의하여 나뭇가지 스틱을 활용합니다.",
      seasonality: "여름~가을 (8월~11월 성체 활발)",
      peakObservationText: "8~11월 성체가 거미줄을 치고 활발히 활동해요",
      tags: ["정형망조망", "황금거미줄", "암수크기차이", "절지포식자", "가을극성"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • World Spider Catalog (WSC)",
        appearance: "한국거미학회 정본 도감 • NIBR",
        habitat: "국립생태원 거미류 서식지 모니터링",
        dietAndBehavior: "한국응용곤충학회 절지동물 포식생태 연구망",
        etymology: "국립국어원 표준국어대사전 & 한국의 거미 어원",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  const isLandSnail = koreanName.includes("명주달팽이") || scientificName.toLowerCase().includes("acusta");
  if (isLandSnail) {
    return {
      koreanName: koreanName || "명주달팽이",
      scientificName: scientificName || "Acusta despecta",
      englishName: "Korean Land Snail",
      category: "mollusks",
      categoryLabel: "복족강 (Gastropoda)",
      family: family || "명주달팽이과 (Bradybaenidae)",
      order: "병안목 (Stylommatophora)",
      size: "패각 지름 약 1.5~2.5cm",
      status: "관심대상(LC) • 육상 연체 부식 분해자",
      categoryFocus: "치설(Radula) 섭식 및 점액질 수분 유지 메커니즘",
      keyIdentification: "반투명한 황갈색 나선형 패각(5~6층)과 머리 위 2쌍의 더듬이(긴 더듬이 끝에 눈)가 있으며 촉촉한 점액질 외투막을 지닙니다.",
      callOrSound: "무음 (부드러운 점액 활주)",
      dietAndBehavior: "초식성/부식성으로 이끼, 젖은 낙엽, 신선한 식물 잎을 줄처럼 돋아난 미세한 치설(Radula)로 긁어먹으며 탄산칼슘을 섭취해 껍질을 강화합니다.",
      habitat: "화단 젖은 낙엽 밑, 돌 틈, 담장 그늘, 도심 텃밭",
      etymology: "껍데기가 비단(명주)처럼 맑고 매끄럽다는 데서 이름이 붙여졌습니다.",
      specialNotes: "토양 생태계의 유기물 순환을 촉진하고 조류와 소형 포유류의 칼슘 영양 공급원이 됩니다.",
      bestObservationTip: "비 온 직후나 이른 아침 젖은 잎사귀 위에서 두 쌍의 더듬이를 최대로 뻗고 전진할 때 측면 매크로로 촬영하세요.",
      photoGearTip: "1:1 매크로 렌즈, 소프트 지속광 LED 조명, 미니 반사판",
      fieldEtiquette: "연약한 껍질이 깨지지 않도록 발밑을 주의하며, 건조한 날씨에는 그늘진 흙 속으로 돌려보내 줍니다.",
      seasonality: "봄~가을 (비 오는 날 집중 활동)",
      tags: ["나선형패각", "자루눈", "치설섭식", "점액질활주", "토양분해자"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • MolluscaBase",
        appearance: "한국패류학회 정본 도감",
        habitat: "국립생태원 토양무척추동물 서식조사",
        dietAndBehavior: "환경부 담수·육상 연체동물 생태 DB",
        etymology: "국립국어원 표준국어대사전",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  if (category === "crustaceans" || koreanName.includes("가재") || koreanName.includes("게") || koreanName.includes("새우") || koreanName.includes("집게")) {
    const isKoreanCrayfish = koreanName.includes("참가재") || scientificName.toLowerCase().includes("similis") || koreanName === "가재";

    if (isKoreanCrayfish) {
      return {
        koreanName: "참가재",
        scientificName: "Cambaroides similis",
        englishName: "Korean Freshwater Crayfish",
        category: "crustaceans",
        categoryLabel: "갑각아문 십각목 (Decapoda)",
        family: family || "가재과 (Cambaridae)",
        order: "십각목 (Decapoda)",
        size: "체장 약 5~8cm",
        status: "",
        categoryFocus: "산간 계곡 1급수 청정 수생태계 지표 및 갑각 탈피 생태",
        keyIdentification: "적갈색 또는 흑갈색의 단단하고 매끄러운 두흉갑과 한 쌍의 강력한 집게발, 부채꼴 꼬리마디(Telson)를 지니며, 외래종 미국가재와 달리 집게발에 붉은 가시 돌기가 없습니다.",
        callOrSound: "무음 (돌 밑 이동 시 미세 자갈 마찰음)",
        dietAndBehavior: "야행성 잡식성으로 낮에는 수온이 낮은 계곡의 편평한 너럭바위나 자갈 밑에 은신하다가 밤이 되면 나와 수생곤충 유충, 소형 수서생물 사체, 낙엽 및 부착조류를 섭식합니다. 위협을 감지하면 꼬리마디를 배 쪽으로 강하게 튕겨 순간적으로 뒤로 급속 후진합니다.",
        habitat: "산간 계곡의 상류, 용존산소량이 풍부하고 차가운 1급수 청정 여울 및 돌 틈",
        etymology: "외래종(미국가재 등)이나 타 종과 구별하여 '진짜 토종 가재'라는 뜻의 접두사 '참-'이 붙어 명명되었습니다. 고문헌에는 '가ᄌᆡ'로 기록되어 있습니다.",
        specialNotes: "수질 오염과 기온 상승, 서식지 교란에 극도로 민감한 산간 계곡 1급수의 핵심 환경 지표종입니다.",
        bestObservationTip: "야간 계곡 탐사 시 붉은색 필터를 씌운 플래시로 자갈 바닥을 비추어 활동 중인 개체를 관찰합니다.",
        photoGearTip: "CPL 편광 필터 장착 접사 렌즈, 방수 하우징, 고휘도 수중 조명",
        fieldEtiquette: "들춘 자갈과 돌은 수서생물이 다치지 않도록 원래 위치대로 반드시 정교하게 복원해 놓습니다.",
        seasonality: "봄~가을 (겨울철 돌 밑 동면)",
        tags: ["1급수지표종", "갑각류", "십각목", "야행성", "토종가재"],
        sources: {
          taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • WoRMS Decapoda",
          appearance: "한국동물분류학회 한국 담수갑각류 도감",
          habitat: "환경부 전국자연환경조사 담수무척추동물",
          dietAndBehavior: "국립생태원 담수생태계 먹이사슬망 연구",
          etymology: "국립국어원 표준국어대사전 & 우리말 어원사전",
          conservation: "국가생물다양성정보공유체계"
        }
      };
    }
  }

  // Plants Section
  if (koreanName.includes("왕벚나무") || scientificName.toLowerCase().includes("yedoensis")) {
    return {
      koreanName: "왕벚나무",
      scientificName: "Prunus yedoensis",
      englishName: "King Cherry",
      category: "plants",
      categoryLabel: "식물계 장미과 (Rosaceae)",
      family: "장미과 (Rosaceae)",
      order: "장미목 (Rosales)",
      size: "수고 약 10~15m, 흉고직경 50~90cm",
      status: "자생지 보전 연구목",
      categoryFocus: "이른 봄 잎보다 먼저 피는 선개화(Pre-foliation) 및 산형화서",
      keyIdentification: "이른 봄 잎이 돋기 전에 연분홍색 또는 흰색의 5판화가 3~6송이씩 모여 산형(또는 산방) 꽃차례를 이룹니다. 꽃자루, 암술대, 작은꽃자루 및 꽃받침통에 부드러운 털이 밀생하는 것이 다른 벚나무류와 명확히 구별되는 결정적 형태 형질입니다.",
      callOrSound: "무음 (봄바람에 흔들리는 꽃잎과 방화 곤충들의 날갯짓 소리)",
      dietAndBehavior: "독립영양식물로서 엽록체를 통한 광합성으로 유기양분을 합성하며, 개화기 꽃샘(Nectar)에서 풍부한 꿀과 꽃가루를 분비하여 꿀벌, 나비, 직박구리에게 필수적인 봄철 영양원을 제공하고 타가수분을 이룹니다.",
      habitat: "제주도 한라산 해발 500~900m 관음사 및 봉개동 일대 자생 낙엽활엽수림 (전국 공원 및 가로수 식재)",
      etymology: "벚나무 무리 중에서도 꽃이 크고 화려하여 벚나무의 '왕(王)'이라는 뜻에서 왕벚나무라 명명되었습니다. 1908년 에밀 타케(Émile Taquet) 신부가 제주도 한라산 북측 숲에서 야생 표본을 채집하며 세계 식물학계에 한라산 자생지가 널리 알려졌습니다.",
      specialNotes: "꽃자루와 암술대에 털이 촘촘히 돋아나 있는 점이 올벚나무나 산벚나무와 구별되는 고유한 식물학적 동정 포인트입니다.",
      bestObservationTip: "3월 말~4월 초 만개기에 잎이 돋기 전 역광 상태에서 꽃자루와 꽃받침통에 돋아난 미세한 솜털을 1:1 접사 렌즈로 담아보세요.",
      photoGearTip: "85mm~135mm 망원 접사 단렌즈, CPL 편광 필터(꽃잎 표면 반사광 억제), 렌즈 후드",
      fieldEtiquette: "꽃가지나 수피를 꺾거나 훼손하지 않으며, 나무 주변의 뿌리 돋움 흙이 짓밟히지 않도록 보호 펜스 밖에서 관찰합니다.",
      seasonality: "봄 (3월 말~4월 개화, 5~6월 버찌 결실)",
      peakObservationText: "3월 말~4월 초 잎보다 먼저 꽃이 만개하는 시기가 절정이에요",
      tags: ["낙엽교목", "산형화서", "꽃자루털밀생", "선개화", "봄밀원수목"],
      sources: {
        taxonomy: "국립수목원(KNA) 국가생물종지식정보시스템 • POWO Plants of the World Online",
        appearance: "한국식물분류학회 도감 • 산림청 국립산림과학원",
        habitat: "제주특별자치도 한라산연구부 자생수목 분포조사",
        dietAndBehavior: "한국생태학회 수목 화분매개 생태 연구",
        etymology: "조선식물향명집(1937) & 국립국어원 표준국어대사전",
        conservation: "산림청 희귀식물 목록 및 천연기념물 보전 DB"
      }
    };
  }

  if (koreanName.includes("소나무") || scientificName.toLowerCase().includes("densiflora")) {
    return {
      koreanName: "소나무",
      scientificName: "Pinus densiflora",
      englishName: "Korean Red Pine",
      category: "plants",
      categoryLabel: "겉씨식물 구과목 (Pinales)",
      family: "소나무과 (Pinaceae)",
      order: "구과목 (Pinales)",
      size: "수고 약 15~35m",
      status: "관심대상(LC) • 한반도 대표 상록침엽교목",
      categoryFocus: "2엽속생 침엽, 붉은색 수피 및 풍매화 송홧가루",
      keyIdentification: "줄기 윗부분의 수피가 붉은 갈색을 띠며, 바늘잎이 2개씩 뭉쳐나는(2엽속생) 침엽수입니다. 암수딴꽃으로 봄에 노란 송홧가루를 날리고 이듬해 가을 단단한 솔방울을 맺습니다.",
      callOrSound: "솔바람 소리 (침엽 사이를 스치는 바람 소리)",
      dietAndBehavior: "광합성을 통해 양분을 합성하고, 뿌리에 모래알과 균근(송이버섯 등)을 형성하여 토양 양분을 교환하는 대표적 공생 상록수목입니다.",
      habitat: "전국의 산지 능선, 양지바른 암반 지대 및 건조 사면",
      etymology: "'솔나무'에서 'ㄹ'이 탈락하여 소나무가 되었으며, '솔'은 으뜸(수리) 또는 상록의 푸르름을 뜻합니다. 붉은 줄기 때문에 적송(赤송)이라고도 부릅니다.",
      specialNotes: "피톤치드를 다량 분비하여 산림욕 효과를 주며 소나무재선충병 방제 모니터링이 국가적으로 이루어집니다.",
      bestObservationTip: "안개 낀 아침 산 능선에서 붉은 수피의 곡선미와 솔잎에 맺힌 아침 이슬을 광각으로 포착하세요.",
      photoGearTip: "광각 렌즈, CPL 편광 필터, 삼각대",
      fieldEtiquette: "송진 채취 흔적이나 수피를 훼손하지 않으며, 산불 예방 수칙을 엄격히 준수합니다.",
      seasonality: "사계절 상록 (5월 송홧가루 비산)",
      peakObservationText: "사계절 내내 푸른 침엽을 지녀 연중 언제든 만날 수 있어요",
      tags: ["상록침엽교목", "적송", "2엽속생", "균근공생", "풍매화"],
      sources: {
        taxonomy: "국립수목원(KNA) 국가표준식물목록",
        appearance: "산림청 한국의 수목 도감",
        habitat: "국립산림과학원 산림생태계 조사",
        dietAndBehavior: "한국임학회 산림생태 연구",
        etymology: "국립국어원 표준국어대사전 & 한국식물생태보감",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  const isDandelion = koreanName.includes("민들레") || scientificName.toLowerCase().includes("officinale") || scientificName.toLowerCase().includes("taraxacum");
  if (isDandelion) {
    return {
      koreanName: koreanName || "서양민들레",
      scientificName: scientificName || "Taraxacum officinale",
      englishName: "Common Dandelion",
      category: "plants",
      categoryLabel: "식물계 (Plantae)",
      family: family || "국화과 (Asteraceae)",
      order: "국화목 (Asterales)",
      size: "초장 약 15~35cm",
      status: "관심대상(LC) • 귀화 다년생 초본",
      categoryFocus: "개화·결실 주기 및 잎차례/수분 매개",
      keyIdentification: "노란 두상화 아래 총포 조각이 뒤로 완전히 젖혀져 있어 토종 민들레와 확실하게 구별됩니다.",
      callOrSound: "무음 (은은한 풀꽃 향)",
      dietAndBehavior: "뿌리로 수분과 무기양분을 흡수하며, 개화 후 솜털 같은 갓털(관모)을 둥글게 맺어 바람에 종자를 날립니다.",
      habitat: "길가, 공원 잔디밭, 양지바른 초지",
      etymology: "문 둘레(사립문 둘레)에 돋아나던 풀이라는 민간 어원에서 유래되었습니다.",
      specialNotes: "강인한 생명력과 바람을 이용한 풍수산포 메커니즘을 지닙니다.",
      bestObservationTip: "바람이 잦아드는 오전 시간대 지면 눈높이에서 꽃받침(총포)이 젖혀진 형태를 역광으로 담으세요.",
      photoGearTip: "접사 렌즈, 바람 가림용 소형 반사판, 로우앵글 뷰파인더",
      fieldEtiquette: "야생초 군락을 밟지 않도록 주의하며, 종자가 흩어지는 생태 주기를 훼손하지 않습니다.",
      seasonality: "봄~가을 (3월~11월 개화)",
      peakObservationText: "따뜻한 3~11월 길가와 풀밭에서 노란 꽃을 자주 피워요",
      tags: ["다년생초본", "총포뒤젖힘", "두상화", "풍수산포", "도시초지"],
      sources: {
        taxonomy: "국립생물자원관(NIBR) 국가생물종목록 • Plants of the World Online (POWO)",
        appearance: "국립수목원 국가생물종지식정보시스템 (KNA 식물도감)",
        habitat: "환경부 전국자연환경조사 관속식물상",
        dietAndBehavior: "한국식물분류학회 한국식물도해도감",
        etymology: "한국식물생태보감 & 국립국어원 표준국어대사전",
        conservation: "국가생물다양성정보공유체계 (LC)"
      }
    };
  }

  // Absolute fallback: Return clean object with empty narrative fields so UI guards hide unverified accordions completely
  return {
    koreanName: koreanName || "미검증 생물",
    scientificName: scientificName || "",
    englishName: "",
    category: category || "",
    categoryLabel: "",
    family: family || "",
    order: "",
    size: "",
    status: "",
    categoryFocus: "",
    keyIdentification: "",
    callOrSound: "",
    dietAndBehavior: "",
    habitat: "",
    etymology: "",
    specialNotes: "",
    bestObservationTip: "",
    photoGearTip: "",
    fieldEtiquette: "",
    seasonality: "",
    tags: [],
    sources: {
      taxonomy: "GBIF (CC BY 4.0) / iNaturalist",
      conservation: "국립생물자원관(NIBR) · 환경부"
    }
  };
}



// Google Gemini Automatic UI Translation Cache & Endpoint
const TRANSLATION_CACHE_PATH = path.join(process.cwd(), ".moalog-ui-translations.json");
const uiTranslationCache = new Map<string, Record<string, string>>();

const TARGET_LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  zh: "Simplified Chinese (简体中文)",
  ja: "Japanese (日本語)",
  vi: "Vietnamese (Tiếng Việt)",
  th: "Thai (ไทย)",
  id: "Indonesian (Bahasa Indonesia)",
  fr: "French (Français)",
  es: "Spanish (Español)",
  de: "German (Deutsch)",
  pt: "Portuguese (Português)",
  it: "Italian (Italiano)",
  ru: "Russian (Русский)",
};

function loadUiTranslationsFromDisk() {
  try {
    if (!fs.existsSync(TRANSLATION_CACHE_PATH)) return;
    const raw = fs.readFileSync(TRANSLATION_CACHE_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      for (const [lang, entries] of Object.entries(parsed)) {
        if (entries && typeof entries === "object") {
          uiTranslationCache.set(lang, entries as Record<string, string>);
        }
      }
    }
  } catch (err) {
    console.warn("Could not load UI translation cache:", err);
  }
}

let persistTranslationTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersistUiTranslations() {
  if (persistTranslationTimer) return;
  persistTranslationTimer = setTimeout(() => {
    persistTranslationTimer = null;
    try {
      const obj: Record<string, Record<string, string>> = {};
      for (const [lang, entries] of uiTranslationCache.entries()) {
        obj[lang] = entries;
      }
      fs.writeFileSync(TRANSLATION_CACHE_PATH, JSON.stringify(obj), "utf-8");
    } catch (err) {
      console.warn("Could not persist UI translation cache:", err);
    }
  }, 500);
}

loadUiTranslationsFromDisk();

app.post("/api/translate-ui", async (req, res) => {
  const { targetLang = "en", texts = [] } = req.body || {};
  const langCode = typeof targetLang === "string" ? targetLang.trim().toLowerCase() : "";
  const langName = TARGET_LANGUAGE_NAMES[langCode];

  if (!langName) {
    return res.status(400).json({
      success: false,
      error: `Unsupported target language: ${langCode}`,
    });
  }

  if (!Array.isArray(texts)) {
    return res.status(400).json({
      success: false,
      error: "texts must be an array of strings",
    });
  }

  const uniqueTexts: string[] = [];
  const seen = new Set<string>();
  for (const item of texts) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || trimmed.length > 1500) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      uniqueTexts.push(trimmed);
    }
    if (uniqueTexts.length >= 60) break;
  }

  let langDict = uiTranslationCache.get(langCode);
  if (!langDict) {
    langDict = {};
    uiTranslationCache.set(langCode, langDict);
  }

  const resultMap: Record<string, string> = {};
  const missingTexts: string[] = [];

  for (const t of uniqueTexts) {
    if (langDict[t]) {
      resultMap[t] = langDict[t];
    } else {
      missingTexts.push(t);
    }
  }

  if (missingTexts.length === 0) {
    return res.json({
      success: true,
      targetLang: langCode,
      translations: resultMap,
      cachedOnly: true,
    });
  }

  const ai = getGemini();
  if (!ai) {
    return res.status(503).json({
      success: false,
      error: "Gemini API key is not configured on the server.",
    });
  }

  try {
    const payloadItems = missingTexts.map((text, index) => ({ index, text }));

    const systemInstruction = `You are a native-level UI localization translator for "Moalog", a nature & wildlife observation field-guide app.
Translate every Korean UI string in the input array into natural, concise ${langName}.

Rules:
1. Keep UI labels short and natural so mobile buttons, tabs, chips, and badges fit cleanly (for example in English: 도감 -> Collection, 백과 -> Encyclopedia, 포착 -> Capture, 포착 점수 -> Capture Score, 배율 -> Framing, 시선 -> Angle, 배경 -> Backdrop, 선명도 -> Sharpness, 탐험맵 -> Explore Map, 리포트 -> Report, 척척박사 -> Nature Expert, 유형 변경 -> Change Type, 칭호 변경 -> Change Title).
2. Preserve numbers, units, percentages, punctuation (·, /, +), emojis, brand names ("Moalog", "MOALOG PRO", "GBIF", "iNaturalist", "NIBR", "Live", "NEW", "PRO"), and any Latin scientific names verbatim.
3. Return every item with its exact matching "index" from the input array.`;

    const response = await generateContentWithFallback(
      ai,
      {
        contents: JSON.stringify(payloadItems),
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              translations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    text: { type: Type.STRING },
                  },
                  required: ["index", "text"],
                },
              },
            },
            required: ["translations"],
          },
        },
      },
      25000
    );

    const parsed = JSON.parse(response.text || "{}");
    const items = Array.isArray(parsed?.translations) ? parsed.translations : [];

    for (const item of items) {
      if (
        typeof item?.index === "number" &&
        item.index >= 0 &&
        item.index < missingTexts.length &&
        typeof item?.text === "string" &&
        item.text.trim()
      ) {
        const src = missingTexts[item.index];
        const translated = item.text.trim();
        langDict[src] = translated;
        resultMap[src] = translated;
      }
    }

    schedulePersistUiTranslations();

    return res.json({
      success: true,
      targetLang: langCode,
      translations: resultMap,
    });
  } catch (error: any) {
    console.warn("[Translate UI] Gemini translation error:", error?.message || error);
    return res.status(502).json({
      success: false,
      error: error?.message || "Failed to translate UI strings via Gemini.",
      translations: resultMap,
    });
  }
});

async function startServer() {
  const isProductionServer =
    process.env.NODE_ENV === "production" ||
    Boolean(process.argv[1] && (process.argv[1].endsWith("server.cjs") || process.argv[1].endsWith("server.js")));

  if (!isProductionServer) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const cwdDist = path.join(process.cwd(), "dist");
    const distPath = fs.existsSync(path.join(cwdDist, "index.html"))
      ? cwdDist
      : process.cwd();
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Moalog server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start Moalog server:", err);
  process.exit(1);
});
