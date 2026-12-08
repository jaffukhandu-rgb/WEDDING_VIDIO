import { workspaceVersion, workspaceEdited, workspaceReplaced } from "./admin-workspace-version.js";
import { deleteDraft, getDraft, saveDraft } from "./admin-draft-store.js";
import { buildVideoInvitationSource, describeVideoTiming } from "./admin-video-html.js";
import { analyzeVideoVisual } from "./video-visual-analyzer.js";
import { findVideoBackground, isSupportedVideoDuration } from "./video-html-contract.js";
import { isEquivalentRendererOrigin, normalizeTemplateTitle, chooseVideoStudioTitle } from "./template-metadata.js";

// Workspace handoff, mode clarity, published Video + HTML loading, and debounced
// local autosave. Existing analysis, preview, and delivery controllers remain the
// sole owners of template validation and API publication.
const API_ROOT = (import.meta.env?.VITE_RENDER_API_URL || "http://127.0.0.1:4174").replace(/\/$/, "");
const params = new URLSearchParams(window.location.search);
const codeInput = document.querySelector("#code-input");
const videoCode = document.querySelector("#video-html-code");
const titleInput = document.querySelector("#video-html-title");
const workspaceTitle = document.querySelector("#workspace-template-title");
const modePill = document.querySelector("#workspace-mode-pill");
const bgBadge = document.querySelector("#workspace-background-badge");
const autosaveStatus = document.querySelector("#draft-autosave-status");
const newButton = document.querySelector("#workspace-new");
const codeTab = document.querySelector("#via-code-tab");
const videoTab = document.querySelector("#via-video-tab");
const videoPanel = document.querySelector("#video-html-panel");
const analyzeCode = document.querySelector("#analyze-code");
const analyzeVideo = document.querySelector("#video-html-analyze");
const clearCode = document.querySelector("#clear-code");
const saveButton = document.querySelector("#admin-save-draft");
const notice = document.querySelector("#admin-edit-notice");
const noticeLabel = document.querySelector("#admin-edit-message");
const editKey = document.querySelector("#admin-edit-key");
const loadEdit = document.querySelector("#admin-load-edit");
const retryEdit = document.querySelector("#admin-edit-retry");
const mainAdminKey = document.querySelector("#admin-api-key");
const publishConfirmBtn = document.querySelector("#publish-confirm");
const publishTemplateBtn = document.querySelector("#publish-template");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

const resumeButton = document.querySelector("#resume-background");
const category = document.querySelector("#publish-category");
const defaultsMode = document.querySelector("#draft-master-mode");
let pendingDefaults = null;
let defaultsSource = "";
let lastSaved = null;
let publishingDraft = null;
let activeDraftId = null;
let workspaceMode = "new"; // "new" | "draft" | "edit" | "video-new"
let pendingVideoId = null;
let pendingVideoUrl = null;
let dirtyForAutosave = false;
let autosaveTimer = null;
let suppressAutosave = false;
let relinkButton = null;

function showMessage(message) {
  if (!notice || !noticeLabel) return;
  notice.hidden = false;
  noticeLabel.textContent = message;
}

function setAutosaveText(message, tone = "") {
  if (!autosaveStatus) return;
  autosaveStatus.textContent = message;
  autosaveStatus.className = "draft-status-pill" + (tone ? " " + tone : "");
}

function currentSourceAndKind() {
  const isVideo = Boolean(videoPanel && !videoPanel.hidden);
  const videoBg = findVideoBackground(isVideo ? videoCode?.value : codeInput?.value);
  return {
    kind: isVideo || videoBg ? "video" : "html",
    html: isVideo ? (videoCode?.value || "") : (codeInput?.value || ""),
    videoBg
  };
}

function updateModeUi() {
  const { videoBg } = currentSourceAndKind();
  const editId = document.documentElement.dataset.editTemplateId || "";
  const bgId = videoBg?.id || pendingVideoId || null;

  resumeButton.hidden = !pendingVideoId || Boolean(currentSourceAndKind().html.trim());
  if (relinkButton) relinkButton.hidden = !videoBg;

  if (modePill) {
    modePill.textContent = editId
      ? (activeDraftId ? "Editing published template (autosaved draft)" : "Editing published template")
      : workspaceMode === "video-new"
        ? "Reusing uploaded background"
        : activeDraftId
          ? "Continuing local draft"
          : "Creating new invitation";
  }

  if (bgBadge) {
    if (bgId) {
      bgBadge.classList.remove("hide");
      bgBadge.textContent = "Background video: " + bgId.slice(0, 8) + "…";
      bgBadge.title = bgId;
    } else {
      bgBadge.classList.add("hide");
      bgBadge.textContent = "";
    }
  }

  if (publishConfirmBtn && publishTemplateBtn) {
    publishConfirmBtn.textContent = editId ? "Update existing template" : "Publish to MongoDB";
    publishTemplateBtn.textContent = editId ? "Review & update template" : "Choose category & publish";
  }
}

function syncUrlParams() {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const next = new URLSearchParams();
  const editId = document.documentElement.dataset.editTemplateId;
  if (editId && OBJECT_ID.test(editId)) next.set("edit", editId);
  if (activeDraftId) next.set("draft", activeDraftId);
  if (!editId && !activeDraftId && pendingVideoId) next.set("video", pendingVideoId);
  const query = next.toString();
  const target = window.location.pathname + (query ? "?" + query : "");
  window.history.replaceState(null, "", target);
}

function syncTitles(fromInput) {
  const val = fromInput?.value ?? "";
  if (fromInput === workspaceTitle && titleInput && titleInput.value !== val) {
    titleInput.value = val;
  } else if (fromInput === titleInput && workspaceTitle && workspaceTitle.value !== val) {
    workspaceTitle.value = val;
  }
}

function loadSource(source, kind, { force = false, title = "", preserveEdit = false } = {}) {
  if (!source || !source.trim()) throw new Error("Empty invitation source.");
  const existing = (codeInput?.value || "").trim() || (videoCode?.value || "").trim();
  if (!force && existing && existing !== source.trim() &&
      !window.confirm("Replace the current invitation code in this workspace?")) {
    return false;
  }
  if (!flushAutosave()) return false;
  workspaceReplaced();
  suppressAutosave = true;
  try {
    const file = document.querySelector("#video-html-file");
    file.value = "";
    file.dispatchEvent(new Event("change"));
    if (!preserveEdit) {
      delete document.documentElement.dataset.editTemplateId;
      delete document.documentElement.dataset.editTemplateCategory;
      delete document.documentElement.dataset.editTemplateRevision;
    }
    if (title && workspaceTitle) {
      workspaceTitle.value = normalizeTemplateTitle(title, "");
      workspaceTitle.dataset.userEdited = "1";
      syncTitles(workspaceTitle);
    }
    const background = findVideoBackground(source);
    if (kind === "video" || background) {
      const apiOrigin = new URL(API_ROOT).origin;
      if (background && !isEquivalentRendererOrigin(background.origin, apiOrigin)) {
        // Legacy templates from another host: preserve the exact Video + HTML source
        // in Via Code if the video host differs, or let admin inspect without regenerating.
        codeTab?.click();
        if (codeInput) codeInput.value = source;
        if (videoCode) videoCode.value = source;
        codeInput.dispatchEvent(new Event("wedding:analyze-current"));
        showMessage("Original video host (" + background.origin + ") differs from current renderer (" +
          apiOrigin + "). Source loaded unchanged in Via Code; check preview before updating.");
        return true;
      }
      videoTab?.click();
      if (videoCode) videoCode.value = source;
      if (codeInput) codeInput.value = source;
      if (background && isEquivalentRendererOrigin(background.origin, apiOrigin) && background.origin !== apiOrigin) {
        // Keep Video + HTML analyze button happy when localhost vs 127.0.0.1 is used locally.
        codeInput.dispatchEvent(new Event("input", { bubbles: true }));
        codeInput.dispatchEvent(new Event("wedding:analyze-current"));
      } else {
        analyzeVideo?.click();
      }
    } else {
      codeTab?.click();
      videoCode.value = "";
      if (codeInput) { codeInput.value = source; codeInput.dispatchEvent(new Event("input")); }
      codeInput.dispatchEvent(new Event("wedding:analyze-current"));
    }
    return true;
  } finally {
    suppressAutosave = false;
  }
}

function persistDraft({ manual = false, customTitle = null } = {}) {
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
  const { kind, html, videoBg } = currentSourceAndKind();
  const bgId = videoBg?.id || pendingVideoId;
  const bgUrl = videoBg?.url || pendingVideoUrl;
  if (!dirtyForAutosave && !activeDraftId && !html.trim() && !bgId) {
    if (manual) showMessage("Enter invitation code or upload a video before saving a draft.");
    return null;
  }
  const resolvedTitle = normalizeTemplateTitle(
    customTitle ?? (workspaceTitle?.value || (kind === "video" ? titleInput?.value : "")),
    "Untitled invitation"
  );
  setAutosaveText("Saving draft…");
  try {
    const draft = saveDraft({
      id: activeDraftId,
      title: resolvedTitle,
      html,
      kind,
      mode: document.documentElement.dataset.editTemplateId
        ? "edit" : (bgId && !html.trim() ? "video-new" : kind === "video" ? "video-new" : "new"),
      templateId: document.documentElement.dataset.editTemplateId || null,
      templateCategory: category.value || document.documentElement.dataset.editTemplateCategory || null,
      masterDefaults: pendingDefaults,
      templateRevision: document.documentElement.dataset.editTemplateRevision || null,
      videoBackgroundId: bgId,
      videoBackgroundUrl: bgUrl,
      allowUnfinished: true,
      autoSaved: !manual
    });
    lastSaved = draft;
    activeDraftId = draft.id;
    dirtyForAutosave = false;
    syncUrlParams();
    updateModeUi();
    const timeLabel = new Date(draft.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    setAutosaveText("Draft saved locally in this browser · " + timeLabel, "good");
    return draft;
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Could not save local draft.";
    setAutosaveText("Draft save failed: " + msg, "error");
    showMessage("Workspace kept. " + msg);
    return null;
  }
}

function scheduleAutosave() {
  if (suppressAutosave) return;
  workspaceEdited();
  dirtyForAutosave = true;
  setAutosaveText("Unsaved local changes…");
  if (autosaveTimer) clearTimeout(autosaveTimer);
  if (!activeDraftId) { persistDraft(); return; }
  autosaveTimer = setTimeout(() => { persistDraft({ manual: false }); }, 700);
}

function flushAutosave() {
  return !dirtyForAutosave || Boolean(persistDraft());
}

function detachDraft() {
  activeDraftId = null;
  lastSaved = null;
  pendingDefaults = null;
  defaultsMode.checked = false;
  pendingVideoId = pendingVideoUrl = null;
  workspaceReplaced();
}
document.addEventListener("wedding:before-workspace-change", event => {
  if (!flushAutosave()) { event.preventDefault(); return; }
  if (event.detail === "replace" || event.detail === "clear") { detachDraft(); syncUrlParams(); }
  if (event.detail === "publish") publishingDraft = lastSaved;
});
document.addEventListener("wedding:draft-defaults", event => {
  pendingDefaults = event.detail;
  defaultsSource = currentSourceAndKind().html;
  scheduleAutosave();
});
document.addEventListener("wedding:fields-ready", event => {
  if (activeDraftId && workspaceTitle.value && lastSaved?.title !== workspaceTitle.value) scheduleAutosave();
  if (!pendingDefaults || defaultsSource !== currentSourceAndKind().html) return;
  defaultsMode.checked = true;
  for (const input of event.detail.querySelectorAll("input:not([type=file]), textarea")) {
    const value = input.dataset.eventKey
      ? pendingDefaults.events?.[Number(input.dataset.eventIndex)]?.[input.dataset.eventKey]
      : pendingDefaults[input.name];
    if (typeof value === "string") input.value = value;
  }
});

category.addEventListener("change", () => {
  document.documentElement.dataset.editTemplateCategory = category.value;
  scheduleAutosave();
});
document.querySelector("#publish-title").addEventListener("input", event => {
  workspaceTitle.value = event.target.value;
  workspaceTitle.dispatchEvent(new Event("input"));
});
const tabDrafts = new Map();
for (const tab of [codeTab, videoTab]) {
  tab.addEventListener("click", event => {
    if (suppressAutosave || (tab === videoTab) === !videoPanel.hidden) return;
    if (!flushAutosave()) { event.stopImmediatePropagation(); return; }
    workspaceEdited();
    const leaving = tab === videoTab ? codeTab : videoTab;
    const incoming = tab === videoTab ? videoCode : codeInput;
    if (incoming.value === currentSourceAndKind().html &&
        (incoming.value.trim() || (!pendingVideoId && !tabDrafts.has(tab)))) return;
    if (activeDraftId) tabDrafts.set(leaving, activeDraftId);
    else tabDrafts.delete(leaving);
    const other = tabDrafts.has(tab) ? getDraft(tabDrafts.get(tab)) : null;
    detachDraft();
    const ds = document.documentElement.dataset;
    delete ds.editTemplateId; delete ds.editTemplateRevision; delete ds.editTemplateCategory;
    if (other && other.html === incoming.value) {
      lastSaved = other; activeDraftId = other.id;
      pendingVideoId = other.videoBackgroundId; pendingVideoUrl = other.videoBackgroundUrl;
      pendingDefaults = other.masterDefaults; defaultsSource = other.html;
      if (other.templateId) ds.editTemplateId = other.templateId;
      if (other.templateRevision) ds.editTemplateRevision = other.templateRevision;
      ds.editTemplateCategory = other.templateCategory || "";
    }
    workspaceTitle.value = lastSaved?.title || "";
    workspaceTitle.dataset.userEdited = workspaceTitle.value ? "1" : "";
    syncTitles(workspaceTitle);
    category.value = ds.editTemplateCategory || "";
    // Invalidate preview/export prepared for the old document.
    suppressAutosave = true;
    try { codeInput.dispatchEvent(new Event("input")); } finally { suppressAutosave = false; }
    syncUrlParams();
    queueMicrotask(updateModeUi);
  }, true);
}

// Track meaningful edits across code, video source, titles, and permanent master defaults.
for (const el of [codeInput, videoCode]) {
  el?.addEventListener("input", () => {
    if (suppressAutosave) return;
    if (currentSourceAndKind().html !== defaultsSource) { pendingDefaults = null; defaultsMode.checked = false; }
    scheduleAutosave();
    updateModeUi();
  });
}
for (const el of [workspaceTitle, titleInput]) {
  el?.addEventListener("input", () => {
    if (workspaceTitle) workspaceTitle.dataset.userEdited = el.value.trim() ? "1" : "";
    syncTitles(el);
    scheduleAutosave();
  });
}
codeInput?.addEventListener("wedding:master-defaults-saved", () => {
  pendingDefaults = null; defaultsMode.checked = false;
  scheduleAutosave();
  persistDraft();
});
codeInput?.addEventListener("wedding:refine-video-design", () => {
  dirtyForAutosave = true;
  scheduleAutosave();
});
document.addEventListener("wedding:background-uploaded", event => {
  const id = event.detail.id;
  if (!UUID.test(id) || !flushAutosave()) { event.preventDefault(); return; }
  // Checkpoint the uploaded asset before generating HTML. Only switch the editor
  // after storage accepts the checkpoint, keeping the previous draft on failure.
  const ds = document.documentElement.dataset;
  const keepTitle = Boolean(ds.editTemplateId || workspaceTitle.dataset.userEdited === "1");
  const nextTitle = chooseVideoStudioTitle(keepTitle ? workspaceTitle.value || titleInput.value : "",
    { displayName: event.detail.name });
  try {
    const draft = saveDraft({
      id: currentSourceAndKind().html.trim() || pendingVideoId ? null : activeDraftId,
      html: "", title: nextTitle, kind: "video",
      templateId: ds.editTemplateId, templateRevision: ds.editTemplateRevision,
      templateCategory: category.value, videoBackgroundId: id,
      videoBackgroundUrl: API_ROOT + "/api/video-backgrounds/" + id, autoSaved: true
    });
    detachDraft();
    activeDraftId = draft.id;
    lastSaved = draft;
    pendingVideoId = id;
    pendingVideoUrl = draft.videoBackgroundUrl;
    videoCode.value = codeInput.value = "";
    suppressAutosave = true;
    try { codeInput.dispatchEvent(new Event("input")); } finally { suppressAutosave = false; }
    workspaceTitle.value = nextTitle;
    if (!keepTitle) delete workspaceTitle.dataset.userEdited;
    syncTitles(workspaceTitle);
    syncUrlParams();
    updateModeUi();
  } catch (error) {
    showMessage("Uploaded background is in the video library. Workspace kept: " + error.message);
    event.preventDefault();
  }
});
document.addEventListener("wedding:video-generated", event => {
  const detail = event.detail || {};
  if (detail.id) pendingVideoId = detail.id;
  if (detail.url) pendingVideoUrl = detail.url;
  dirtyForAutosave = true;
  persistDraft({ manual: false });
});

// Flush pending autosave on navigation, tab hide, or page exit.
window.addEventListener("beforeunload", event => {
  if (!flushAutosave()) { event.preventDefault(); event.returnValue = ""; }
});
window.addEventListener("pagehide", flushAutosave);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushAutosave();
});
// A failed autosave must not lock the admin out of the Drafts page needed
// to recover storage space. Keep the current workspace open, with all edits.
function navigateSidebar(event) {
  if (event.defaultPrevented) return;
  // Native modified clicks already preserve the current workspace tab.
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  if (flushAutosave()) return;

  const link = event.currentTarget;
  const originalTarget = link.getAttribute("target");
  const originalRel = link.getAttribute("rel");
  link.setAttribute("target", "_blank");
  link.setAttribute("rel", "noopener noreferrer");
  // Let the browser follow the native link in a new tab, then restore its
  // attributes for subsequent navigation when autosave is available again.
  setTimeout(() => {
    if (originalTarget === null) link.removeAttribute("target");
    else link.setAttribute("target", originalTarget);
    if (originalRel === null) link.removeAttribute("rel");
    else link.setAttribute("rel", originalRel);
  }, 0);
  showMessage("Draft could not be saved. Sidebar pages open in a new tab to keep your current workspace intact. Manage local drafts, then return here and save again.");
}
for (const link of document.querySelectorAll(".admin-sidebar nav a")) {
  link.addEventListener("click", navigateSidebar);
}

// Clear only the matching draft after a confirmed publish or update.
document.addEventListener("wedding:template-published", event => {
  const saved = event.detail || {};
  const snapshot = publishingDraft;
  publishingDraft = null;
  if (saved.switched) {
    if (snapshot) {
      try { deleteDraft(snapshot.id, snapshot); } catch { showMessage("Published, but the saved draft could not be cleared."); }
    }
    return;
  }
  if (!saved.unchanged || pendingDefaults) {
    dirtyForAutosave = true;
    persistDraft();
    return;
  }
  let cleared = false;
  if (saved.title && workspaceTitle) {
    workspaceTitle.value = saved.title;
    syncTitles(workspaceTitle);
  }
  if (activeDraftId) {
    try {
      if (snapshot && activeDraftId === snapshot.id) cleared = deleteDraft(activeDraftId, snapshot);
    } catch { showMessage("Published, but could not clear the saved draft."); return; }
    activeDraftId = null;
  }
  dirtyForAutosave = false;
  if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
  workspaceMode = "edit";
  syncUrlParams();
  updateModeUi();
  setAutosaveText(cleared ? "Published · Matching local draft cleared" : "Published", "good");
});

saveButton?.addEventListener("click", () => {
  const currentTitle = workspaceTitle?.value?.trim() || titleInput?.value?.trim() || "Untitled Invitation";
  const name = window.prompt("Name this local draft (HTML source only; video files are not saved in drafts):", currentTitle);
  if (name === null) return;
  if (workspaceTitle) {
    workspaceTitle.value = name.trim() || currentTitle;
    workspaceTitle.dispatchEvent(new Event("input"));
  }
  const draft = persistDraft({ manual: true, customTitle: name });
  if (draft) {
    showMessage('Draft "' + draft.title + '" saved locally in this browser. Open Drafts anytime to continue.');
  }
});

newButton?.addEventListener("click", () => {
  const { html } = currentSourceAndKind();
  if ((html.trim() || pendingVideoId) && !window.confirm("Start a brand new invitation? Current edits will be saved in Drafts first.")) {
    return;
  }
  if (!flushAutosave()) return;
  detachDraft();
  tabDrafts.clear();
  category.value = "";
  loadEdit.hidden = retryEdit.hidden = editKey.hidden = true;
  suppressAutosave = true;
  try {
    activeDraftId = null;
    pendingVideoId = null;
    pendingVideoUrl = null;
    dirtyForAutosave = false;
    if (autosaveTimer) { clearTimeout(autosaveTimer); autosaveTimer = null; }
    delete document.documentElement.dataset.editTemplateId;
    delete document.documentElement.dataset.editTemplateCategory;
    delete document.documentElement.dataset.editTemplateRevision;
    if (workspaceTitle) {
      workspaceTitle.value = "";
      delete workspaceTitle.dataset.userEdited;
    }
    if (titleInput) titleInput.value = "";
    codeTab.click();
    if (videoCode) videoCode.value = "";
    clearCode?.click();
    codeInput.value = ""; codeInput.dispatchEvent(new Event("input"));
    document.querySelector("#video-html-file").value = "";
    document.querySelector("#video-html-file").dispatchEvent(new Event("change"));
    if (notice) notice.hidden = true;
    workspaceMode = "new";
    syncUrlParams();
    updateModeUi();
    setAutosaveText("Local draft ready · Autosave starts when you edit");
  } finally {
    suppressAutosave = false;
  }
});

// Keep admin keys synced between the top Edit loader and Section 5 Export/Publish.
editKey?.addEventListener("input", () => {
  if (mainAdminKey && mainAdminKey.value !== editKey.value) {
    mainAdminKey.value = editKey.value;
    mainAdminKey.dispatchEvent(new Event("input", { bubbles: true }));
  }
});
mainAdminKey?.addEventListener("input", () => {
  if (editKey && editKey.value !== mainAdminKey.value) {
    editKey.value = mainAdminKey.value;
  }
});

// Restore draft on load (?draft=...) or edit+draft (?edit=...&draft=...)
const draftId = params.get("draft");
if (draftId) {
  const draft = getDraft(draftId);
  if (!draft) {
    showMessage("This draft is not available in this browser.");
  } else {
    activeDraftId = draft.id;
    lastSaved = draft;
    pendingDefaults = draft.masterDefaults;
    defaultsSource = draft.html;
    category.value = draft.templateCategory || "";
    document.documentElement.dataset.editTemplateCategory = category.value;
    pendingVideoId = draft.videoBackgroundId;
    pendingVideoUrl = draft.videoBackgroundUrl;
    if (draft.templateId) {
      document.documentElement.dataset.editTemplateId = draft.templateId;
      if (draft.templateCategory) document.documentElement.dataset.editTemplateCategory = draft.templateCategory;
      if (draft.templateRevision) document.documentElement.dataset.editTemplateRevision = draft.templateRevision;
      workspaceMode = "edit";
    } else {
      workspaceMode = "draft";
    }
    if (draft.html.trim()) {
      loadSource(draft.html, draft.kind, { force: true, title: draft.title, preserveEdit: Boolean(draft.templateId) });
    } else if (draft.videoBackgroundId || draft.kind === "video") {
      suppressAutosave = true;
      try { videoTab?.click(); } finally { suppressAutosave = false; }
    }
    if (!draft.html.trim() && workspaceTitle) { workspaceTitle.value = draft.title; syncTitles(workspaceTitle); }
    document.documentElement.dataset.editTemplateCategory = category.value;
    updateModeUi();
    setAutosaveText("Draft restored locally", "good");
    showMessage('Loaded local draft "' + draft.title + '". It stays in this browser until published.');
  }
}

// Reuse uploaded background video (?video=<uuid>) only when no draft was restored.
const videoId = params.get("video");
if (UUID.test(videoId || "") && !draftId) {
  workspaceMode = "video-new";
  pendingVideoId = videoId.toLowerCase();
  pendingVideoUrl = API_ROOT + "/api/video-backgrounds/" + pendingVideoId;
  suppressAutosave = true;
  try { videoTab.click(); } finally { suppressAutosave = false; }
  // The selected library name belongs to this new workspace, not the prior draft.
  workspaceTitle.value = chooseVideoStudioTitle("", { displayName: params.get("videoName") });
  delete workspaceTitle.dataset.userEdited;
  syncTitles(workspaceTitle);
  updateModeUi();
  scheduleAutosave();
  if (flushAutosave()) void resumeGeneration();
}
async function resumeGeneration() {
  if (resumeButton.disabled || currentSourceAndKind().html.trim() || !UUID.test(pendingVideoId || "")) return;
  const version = workspaceVersion();
  const canonical = new URL(API_ROOT + "/api/video-backgrounds/" + pendingVideoId);
  const stored = pendingVideoUrl && new URL(pendingVideoUrl);
  const url = stored && stored.pathname === canonical.pathname && isEquivalentRendererOrigin(stored.origin, canonical.origin)
    ? stored.href : canonical.href;
  resumeButton.disabled = true;
  showMessage("Analyzing the previously uploaded video. No re-upload needed…");
  try {
    const visualAnalysis = await analyzeVideoVisual(url, percent => {
      if (version === workspaceVersion()) showMessage("Analyzing saved video for readable invitation placement: " + percent + "%");
    }); // Library handoff starts locally; enable AI and refine explicitly in the workspace.
    if (version !== workspaceVersion() || currentSourceAndKind().html.trim()) return;
    const source = buildVideoInvitationSource({
      id: pendingVideoId, url, title: chooseVideoStudioTitle(workspaceTitle?.value || titleInput?.value), visualAnalysis
    });
    if (!loadSource(source, "video", { preserveEdit: true })) return;
    dirtyForAutosave = true;
    if (!persistDraft()) return;
    showMessage("Saved video analyzed. " + describeVideoTiming(visualAnalysis) +
      " Analysis confidence: " + visualAnalysis.confidence + ". " +
      (visualAnalysis.warnings.join(" ") || "Review the full invitation before publishing."));
  } catch (error) {
    if (version !== workspaceVersion()) return;
    showMessage("Automatic analysis of the saved video failed: " +
      (error instanceof Error ? error.message : "Video frames unavailable.") +
      " No source code was replaced. Check that the renderer is running and the stored video plays.");
  } finally {
    resumeButton.disabled = false;
    updateModeUi();
  }
}
resumeButton.addEventListener("click", resumeGeneration);

// Load published template for editing (?edit=<24-hex>) when no draft already restored it.
const editId = params.get("edit");
if (OBJECT_ID.test(editId || "") && !draftId) {
  showMessage("Editing a published template. Enter your Admin key to load it securely.");
  if (editKey) { editKey.hidden = false; editKey.focus(); }
  if (loadEdit) loadEdit.hidden = false;

  const performLoadEdit = async () => {
    if (loadEdit.disabled) return;
    const version = workspaceVersion();
    const key = (editKey?.value || mainAdminKey?.value || "").trim();
    if (!key) {
      showMessage("Enter the Admin key before loading this template.");
      editKey?.focus();
      return;
    }
    if (loadEdit) { loadEdit.disabled = true; loadEdit.setAttribute("aria-busy", "true"); }
    if (retryEdit) retryEdit.hidden = true;
    showMessage("Loading the published invitation for editing…");
    try {
      const response = await fetch(API_ROOT + "/api/admin/templates/" + editId, {
        headers: { "X-Admin-Key": key }, cache: "no-store"
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Could not load template (HTTP " + response.status + ").");
      if (version !== workspaceVersion()) return;
      const template = result.template;
      const kind = /<video\b[^>]*data-wedding-background\s*=/i.test(template.html) ? "video" : "html";
      const loaded = loadSource(template.html, kind, { title: template.title });
      if (!loaded) {
        if (dirtyForAutosave) return;
        showMessage("Kept existing workspace code. Click Load template again if you want to load the published template.");
        return;
      }
      activeDraftId = lastSaved = null;
      tabDrafts.clear();
      defaultsMode.checked = false;
      pendingVideoId = pendingVideoUrl = null;
      pendingDefaults = null;
      category.value = template.category;
      document.documentElement.dataset.editTemplateId = editId;
      document.documentElement.dataset.editTemplateCategory = template.category;
      if (template.revision) document.documentElement.dataset.editTemplateRevision = template.revision;
      if (mainAdminKey) {
        mainAdminKey.value = key;
        mainAdminKey.dispatchEvent(new Event("input", { bubbles: true }));
      }
      if (editKey) editKey.hidden = true;
      if (loadEdit) loadEdit.hidden = true;
      if (retryEdit) retryEdit.hidden = true;
      workspaceMode = "edit";
      syncUrlParams();
      updateModeUi();
      showMessage('Editing "' + template.title + '". Edit HTML or permanent defaults, preview & validate, then save the update.');
    } catch (error) {
      if (version !== workspaceVersion()) return;
      if (retryEdit) retryEdit.hidden = false;
      showMessage(error instanceof Error ? error.message : "Unable to load published template.");
    } finally {
      if (loadEdit) { loadEdit.disabled = false; loadEdit.removeAttribute("aria-busy"); }
    }
  };

  loadEdit?.addEventListener("click", () => { void performLoadEdit(); });
  retryEdit?.addEventListener("click", () => { void performLoadEdit(); });
  editKey?.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); void performLoadEdit(); }
  });
}


// Repair a stale video reference without regenerating the invitation.
function resolveRelinkId(value) {
  const text = value.trim();
  if (UUID.test(text)) return text.toLowerCase();
  const url = new URL(text, window.location.href);
  if (url.username || url.password || url.hash) throw new Error("Invalid video link.");
  const studio = url.origin === window.location.origin && url.pathname === "/admin.html";
  const api = isEquivalentRendererOrigin(url.origin, new URL(API_ROOT).origin);
  const id = studio ? url.searchParams.get("video")
    : api && !url.search ? /^\/api\/video-backgrounds\/([^/]+)$/.exec(url.pathname)?.[1]
      : null;
  if (!UUID.test(id || "")) throw new Error("Paste a full video UUID, renderer video address, or the Cloudinary Use in Studio (New) link.");
  return id.toLowerCase();
}

function relinkSource(html, id) {
  const previous = findVideoBackground(html);
  if (!previous || !UUID.test(id)) throw new Error("A valid existing Video + HTML source is required.");
  const url = API_ROOT + "/api/video-backgrounds/" + id;
  let changed = 0;
  const updated = html.replace(/<video\b[^>]*>/gi, tag => {
    if (!/\sdata-wedding-background\s*=/i.test(tag)) return tag;
    const current = findVideoBackground(tag);
    if (!current || current.id !== previous.id) throw new Error("Ambiguous background reference. Original draft kept.");
    changed++;
    return tag
      .replace(/(\sdata-wedding-background\s*=\s*)(["'])([^"']+)\2/i,
        (_match, prefix, quote) => prefix + quote + id + quote)
      .replace(/(\ssrc\s*=\s*)(["'])([^"']+)\2/i,
        (_match, prefix, quote) => prefix + quote + url + quote);
  });
  const background = findVideoBackground(updated);
  if (changed !== 1 || background?.id !== id || background.url !== new URL(url).href) {
    throw new Error("Could not safely replace exactly one background video. Original draft kept.");
  }
  return { html: updated, url };
}

function verifyReplacementVideo(url) {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    const timer = setTimeout(() => finish(new Error("Replacement MP4 took too long to load. Original draft kept.")), 15000);
    function finish(error, duration) {
      clearTimeout(timer);
      video.onloadeddata = video.onerror = null;
      video.removeAttribute("src");
      video.load();
      if (error) reject(error); else resolve(duration);
    }
    video.onloadeddata = () => {
      if (!isSupportedVideoDuration(video.duration) || !video.videoWidth) {
        finish(new Error("Replacement MP4 is not a supported 5–120-second video."));
      } else finish(null, video.duration);
    };
    video.onerror = () => finish(new Error("Replacement video could not load. Check that this exact asset plays in Cloudinary."));
    video.src = url;
  });
}

async function relinkBackground() {
  const original = currentSourceAndKind();
  if (!original.videoBg || relinkButton.disabled) return;
  const input = window.prompt("Right-click the correct video's Use in Studio (New) link in Cloudinary, copy its link address, and paste it here. You can also paste its video address or full UUID.");
  if (!input?.trim()) return;
  relinkButton.disabled = true;
  try {
    const id = resolveRelinkId(input);
    const updated = relinkSource(original.html, id);
    if (updated.html === original.html) throw new Error("This is already the linked background. Choose the available replacement video.");
    const version = workspaceVersion();
    showMessage("Checking the replacement background video…");
    const duration = await verifyReplacementVideo(updated.url);
    if (version !== workspaceVersion() || currentSourceAndKind().html !== original.html) {
      throw new Error("Workspace changed during verification. No reference was replaced.");
    }
    if (!window.confirm("Replacement MP4 verified (" + duration.toFixed(1) + " seconds). Use this exact video in a new repaired local draft? Choose only the same footage; existing scene timings are unchanged. Temporary sample edits and uploads are not saved in drafts. Your original draft will be kept.")) {
      showMessage("Relink cancelled. Original draft kept.");
      return;
    }
    if (!flushAutosave()) return;
    const ds = document.documentElement.dataset;
    const draft = saveDraft({
      title: workspaceTitle.value || titleInput.value || "Repaired invitation",
      html: updated.html,
      kind: "video",
      mode: ds.editTemplateId ? "edit" : "video-new",
      templateId: ds.editTemplateId || null,
      templateRevision: ds.editTemplateRevision || null,
      templateCategory: category.value || ds.editTemplateCategory || null,
      masterDefaults: defaultsSource === original.html ? pendingDefaults : null,
      videoBackgroundId: id,
      videoBackgroundUrl: updated.url,
      autoSaved: true
    });
    window.location.assign(window.location.pathname + "?draft=" + encodeURIComponent(draft.id));
  } catch (error) {
    showMessage(error instanceof Error ? error.message : "Unable to relink background. Original draft kept.");
  } finally {
    relinkButton.disabled = false;
  }
}

if (bgBadge) {
  relinkButton = document.createElement("button");
  relinkButton.type = "button";
  relinkButton.textContent = "Relink background";
  relinkButton.title = "Connect existing HTML to an available replacement MP4 without regenerating its design";
  relinkButton.hidden = true;
  bgBadge.insertAdjacentElement("afterend", relinkButton);
  relinkButton.addEventListener("click", () => { void relinkBackground(); });
}

updateModeUi();
