import { useState } from "react";
import { DrivingSettingsSheet } from "./components/DrivingSettingsSheet";
import { DrivingView } from "./components/DrivingView";
import { FilterDrawer, type DrawerTab } from "./components/FilterDrawer";
import { StudyView } from "./components/StudyView";
import { speechEngine } from "./engine/speech";
import { useStudyStore } from "./store/useStudyStore";
import { DEFAULT_FILTER } from "./types/state";

export function App() {
  const store = useStudyStore();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("filter");
  const [driveSettingsOpen, setDriveSettingsOpen] = useState(false);

  const openDrawer = (tab: DrawerTab = "filter") => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  if (store.state.lastMode === "driving") {
    return (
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
        onExitDriving={() => {
          speechEngine.stop();
          store.setMode("study");
        }}
      />
    );
  }

  return (
    <>
      <StudyView
        state={store.state}
        queue={store.queue}
        currentIndex={store.currentIndex}
        currentWord={store.currentWord}
        onNext={() => {
          speechEngine.stop();
          store.goNext();
        }}
        onPrev={() => {
          speechEngine.stop();
          store.goPrev();
        }}
        onToggleTag={store.toggleWordTag}
        onMarkReviewed={store.markReviewed}
        onOpenDrawer={openDrawer}
        onOpenDrivingSettings={() => setDriveSettingsOpen(true)}
        onEnterDriving={() => {
          speechEngine.stop();
          speechEngine.unlock();
          store.setMode("driving");
        }}
        onCycleTheme={store.setTheme}
        onToggleAutoSpeak={store.setAutoSpeakOnCard}
        onResetFilter={() => store.updateFilter(() => ({ ...DEFAULT_FILTER }))}
      />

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
        onDeleteTag={store.deleteTag}
        onJumpToIndex={store.jumpToIndex}
        onResetProgress={store.resetCurrentProgress}
        onImportBackup={store.importBackup}
        syncEndpoint={store.syncEndpoint}
        syncStatus={store.syncStatus}
        syncError={store.syncError}
        lastSyncedAt={store.lastSyncedAt}
        onConnectSync={store.connectSync}
        onDisconnectSync={store.disconnectSync}
        onSyncNow={store.syncNow}
      />

      {driveSettingsOpen && (
        <DrivingSettingsSheet
          state={store.state}
          onUpdateDriving={store.updateDriving}
          onClose={() => setDriveSettingsOpen(false)}
        />
      )}
    </>
  );
}

export default App;
