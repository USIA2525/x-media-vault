export interface VaultSettings {
  autoCacheOnFavorite: boolean;
  maxCaptured: number;
  showCapturedBadge: boolean;
  downloadTemplate: string;
  blurSensitive: boolean;
  blurTags: string[];
  videoLoop: boolean;
  videoVolume: number;
}

export const SETTINGS_KEY = "vaultSettings";

export const DEFAULT_SETTINGS: VaultSettings = {
  autoCacheOnFavorite: true,
  maxCaptured: 500,
  showCapturedBadge: false,
  downloadTemplate: "XMediaVault/{handle}/{date}_{id}_{index}.{ext}",
  blurSensitive: false,
  blurTags: [],
  videoLoop: true,
  videoVolume: 0.7,
};

export async function loadSettings(): Promise<VaultSettings> {
  try {
    const data = await chrome.storage.local.get(SETTINGS_KEY);
    const raw = data[SETTINGS_KEY] as Partial<VaultSettings> | undefined;
    if (!raw || typeof raw !== "object") return { ...DEFAULT_SETTINGS };
    return {
      autoCacheOnFavorite: typeof raw.autoCacheOnFavorite === "boolean" ? raw.autoCacheOnFavorite : DEFAULT_SETTINGS.autoCacheOnFavorite,
      maxCaptured: typeof raw.maxCaptured === "number" && raw.maxCaptured >= 50 && raw.maxCaptured <= 5000 ? Math.round(raw.maxCaptured) : DEFAULT_SETTINGS.maxCaptured,
      showCapturedBadge: typeof raw.showCapturedBadge === "boolean" ? raw.showCapturedBadge : DEFAULT_SETTINGS.showCapturedBadge,
      downloadTemplate: typeof raw.downloadTemplate === "string" && raw.downloadTemplate.trim() ? raw.downloadTemplate.trim() : DEFAULT_SETTINGS.downloadTemplate,
      blurSensitive: typeof raw.blurSensitive === "boolean" ? raw.blurSensitive : DEFAULT_SETTINGS.blurSensitive,
      blurTags: Array.isArray(raw.blurTags) ? raw.blurTags.filter((s): s is string => typeof s === "string" && s.trim().length > 0) : [],
      videoLoop: typeof raw.videoLoop === "boolean" ? raw.videoLoop : DEFAULT_SETTINGS.videoLoop,
      videoVolume: typeof raw.videoVolume === "number" && raw.videoVolume >= 0 && raw.videoVolume <= 1 ? raw.videoVolume : DEFAULT_SETTINGS.videoVolume,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(next: VaultSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
}
