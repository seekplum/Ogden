import { useEffect } from "react";
import { type DrivingConfig, type PersistedStateV1 } from "../types/state";
import { DrivingSettingsPanel } from "./DrivingSettingsPanel";

interface DrivingSettingsSheetProps {
  state: PersistedStateV1;
  onUpdateDriving: (patch: Partial<DrivingConfig>) => void;
  onToggleAutoSpeak?: (enabled: boolean) => void;
  onClose: () => void;
}

export function DrivingSettingsSheet({
  state,
  onUpdateDriving,
  onToggleAutoSpeak,
  onClose
}: DrivingSettingsSheetProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="drawer-backdrop"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="播放节奏与语音配置"
    >
      <div className="drawer-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-handle" />
        <div className="drawer-header">
          <h3>播放节奏与语音配置</h3>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="关闭设置"
          >
            ✕
          </button>
        </div>
        <div className="drawer-body">
          <DrivingSettingsPanel
            state={state}
            onUpdateDriving={onUpdateDriving}
            onToggleAutoSpeak={onToggleAutoSpeak}
          />
        </div>
        <div className="drawer-footer">
          <button type="button" className="primary-btn full" onClick={onClose}>
            完成并应用
          </button>
        </div>
      </div>
    </div>
  );
}
