import { useRef, useState } from "react";
import { DrivingView } from "./components/DrivingView";
import { FilterDrawer, type DrawerTab } from "./components/FilterDrawer";
import { StudyView } from "./components/StudyView";
import { speechEngine } from "./engine/speech";
import { buildSyncShareUrl, getSyncEndpoint } from "./store/sync";
import { useStudyStore } from "./store/useStudyStore";
import { DEFAULT_FILTER } from "./types/state";

export function App() {
  const store = useStudyStore();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("filter");
  const [shareToast, setShareToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const shareBusyRef = useRef(false);

  const flashToast = (msg: string) => {
    setShareToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setShareToast(null);
    }, 2400);
  };

  // 分享：已配置同步则复制同步链接；未配置先创建同步空间（随机 token）再分享
  const handleShare = async () => {
    if (shareBusyRef.current) return;
    shareBusyRef.current = true;
    try {
      let endpoint = store.syncEndpoint ?? getSyncEndpoint();
      if (!endpoint) {
        flashToast("正在创建同步空间…");
        const err = await store.createSync();
        if (err) {
          flashToast(err);
          return;
        }
        endpoint = getSyncEndpoint();
      }
      if (!endpoint) return;
      try {
        await navigator.clipboard.writeText(buildSyncShareUrl(endpoint));
        flashToast("已复制同步链接，其他设备打开即可同步进度");
      } catch {
        flashToast("复制失败，请到「配置与备份 → 云端同步」手动复制");
      }
    } finally {
      shareBusyRef.current = false;
    }
  };

  const openDrawer = (tab: DrawerTab = "filter") => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const drawer = (
    <FilterDrawer
      open={drawerOpen}
      initialTab={drawerTab}
      state={store.state}
      queue={store.queue}
      currentIndex={store.currentIndex}
      currentWord={store.currentWord}
      tagCounts={store.tagCounts}
      onClose={() => setDrawerOpen(false)}
      onUpdateFilter={store.updateFilter}
      onReshuffle={store.reshuffle}
      onCreateTag={store.createTag}
      onUpdateTag={store.updateTag}
      onDeleteTag={store.deleteTag}
      onJumpToIndex={store.jumpToIndex}
      onResetProgress={store.resetCurrentProgress}
      onImportBackup={store.importBackup}
      syncEndpoint={store.syncEndpoint}
      syncStatus={store.syncStatus}
      syncError={store.syncError}
      lastSyncedAt={store.lastSyncedAt}
      onConnectSync={store.connectSync}
      onCreateSync={store.createSync}
      onDisconnectSync={store.disconnectSync}
      onSyncNow={store.syncNow}
      onUpdateDriving={store.updateDriving}
      onToggleAutoSpeak={store.setAutoSpeakOnCard}
    />
  );

  if (store.state.lastMode === "driving") {
    return (
      <>
        <DrivingView
          state={store.state}
          queue={store.queue}
          currentIndex={store.currentIndex}
          currentWord={store.currentWord}
          autoStart={store.state.driving.autoStartOnEnter}
          onGoNext={store.goNext}
          onGoPrev={store.goPrev}
          onMarkReviewed={store.markReviewed}
          onToggleTag={store.toggleWordTag}
          onUpdateDriving={store.updateDriving}
          onToggleAutoSpeak={store.setAutoSpeakOnCard}
          onOpenDrawer={openDrawer}
          onExitDriving={() => {
            speechEngine.stop();
            store.setMode("study");
          }}
        />
        {drawer}
      </>
    );
  }

  return (
    <>
      <StudyView
        state={store.state}
        queue={store.queue}
        currentIndex={store.currentIndex}
        currentWord={store.currentWord}
        drawerOpen={drawerOpen}
        onNext={() => {
          speechEngine.stop();
          speechEngine.unlock();
          store.goNext();
        }}
        onPrev={() => {
          speechEngine.stop();
          speechEngine.unlock();
          store.goPrev();
        }}
        onToggleTag={store.toggleWordTag}
        onMarkReviewed={store.markReviewed}
        onOpenDrawer={openDrawer}
        onShare={() => void handleShare()}
        onEnterDriving={() => {
          speechEngine.stop();
          speechEngine.unlock();
          store.setMode("driving");
        }}
        onCycleTheme={store.setTheme}
        onToggleAutoSpeak={store.setAutoSpeakOnCard}
        onResetFilter={() => store.updateFilter(() => ({ ...DEFAULT_FILTER }))}
      />

      {drawer}

      {shareToast && <div className="app-toast">{shareToast}</div>}
    </>
  );
}

export default App;
