import { DRIVING_LIMITS, type DrivingConfig, type PersistedStateV1 } from "../types/state";

interface DrivingSettingsSheetProps {
  state: PersistedStateV1;
  onUpdateDriving: (patch: Partial<DrivingConfig>) => void;
  onClose: () => void;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return DRIVING_LIMITS.speechRate.min;
  const stepped = Math.round(value / 0.05) * 0.05;
  return Math.min(
    DRIVING_LIMITS.speechRate.max,
    Math.max(DRIVING_LIMITS.speechRate.min, Number(stepped.toFixed(2)))
  );
}

export function DrivingSettingsSheet({
  state,
  onUpdateDriving,
  onClose
}: DrivingSettingsSheetProps) {
  const cfg = state.driving;

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="drawer-sheet dark-sheet" onClick={(e) => e.stopPropagation()}>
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
        <div className="drawer-body driving-settings-body">
          <label className="setting-row">
            <div>
              <div>自动下一个单词</div>
              <div className="setting-sub">单个单词播报完成后自动切换下一词</div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoNextWord}
              onChange={(e) => onUpdateDriving({ autoNextWord: e.target.checked })}
            />
          </label>

          <label className="setting-row">
            <div>
              <div>进入自动播放自动开始</div>
              <div className="setting-sub">切入播放模式立即自动朗读并推进</div>
            </div>
            <input
              type="checkbox"
              checked={cfg.autoStartOnEnter}
              onChange={(e) => onUpdateDriving({ autoStartOnEnter: e.target.checked })}
            />
          </label>

          <div className="setting-row column">
            <div className="setting-label-line">
              <span>单词、释义与例句重复次数</span>
              <strong>{cfg.wordRepeats} 次</strong>
            </div>
            <div className="number-control-row">
              <div className="quick-nums">
                {[1, 2, 3, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`quick-num-btn ${cfg.wordRepeats === n ? "active" : ""}`}
                    onClick={() => onUpdateDriving({ wordRepeats: n })}
                  >
                    {n}次
                  </button>
                ))}
              </div>
              <div className="stepper-box">
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      wordRepeats: clampNumber(
                        cfg.wordRepeats - 1,
                        DRIVING_LIMITS.wordRepeats.min,
                        DRIVING_LIMITS.wordRepeats.max
                      )
                    })
                  }
                  aria-label="减少重复次数"
                >
                  −
                </button>
                <input
                  type="number"
                  min={DRIVING_LIMITS.wordRepeats.min}
                  max={DRIVING_LIMITS.wordRepeats.max}
                  value={cfg.wordRepeats}
                  onChange={(e) =>
                    onUpdateDriving({
                      wordRepeats: clampNumber(
                        Number(e.target.value),
                        DRIVING_LIMITS.wordRepeats.min,
                        DRIVING_LIMITS.wordRepeats.max
                      )
                    })
                  }
                  aria-label="自定义重复次数"
                />
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      wordRepeats: clampNumber(
                        cfg.wordRepeats + 1,
                        DRIVING_LIMITS.wordRepeats.min,
                        DRIVING_LIMITS.wordRepeats.max
                      )
                    })
                  }
                  aria-label="增加重复次数"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="setting-row column">
            <div className="setting-label-line">
              <span>单个单词思考秒数</span>
              <strong>{cfg.thinkSeconds} 秒</strong>
            </div>
            <div className="number-control-row">
              <div className="quick-nums">
                {[0, 2, 3, 5, 8].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`quick-num-btn ${cfg.thinkSeconds === sec ? "active" : ""}`}
                    onClick={() => onUpdateDriving({ thinkSeconds: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
              <div className="stepper-box">
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      thinkSeconds: clampNumber(
                        cfg.thinkSeconds - 1,
                        DRIVING_LIMITS.thinkSeconds.min,
                        DRIVING_LIMITS.thinkSeconds.max
                      )
                    })
                  }
                  aria-label="减少思考秒数"
                >
                  −
                </button>
                <input
                  type="number"
                  min={DRIVING_LIMITS.thinkSeconds.min}
                  max={DRIVING_LIMITS.thinkSeconds.max}
                  value={cfg.thinkSeconds}
                  onChange={(e) =>
                    onUpdateDriving({
                      thinkSeconds: clampNumber(
                        Number(e.target.value),
                        DRIVING_LIMITS.thinkSeconds.min,
                        DRIVING_LIMITS.thinkSeconds.max
                      )
                    })
                  }
                  aria-label="自定义思考秒数"
                />
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      thinkSeconds: clampNumber(
                        cfg.thinkSeconds + 1,
                        DRIVING_LIMITS.thinkSeconds.min,
                        DRIVING_LIMITS.thinkSeconds.max
                      )
                    })
                  }
                  aria-label="增加思考秒数"
                >
                  +
                </button>
              </div>
            </div>
            <input
              type="range"
              min={DRIVING_LIMITS.thinkSeconds.min}
              max={DRIVING_LIMITS.thinkSeconds.max}
              step={1}
              value={cfg.thinkSeconds}
              onChange={(e) => onUpdateDriving({ thinkSeconds: Number(e.target.value) })}
            />
          </div>

          <div className="setting-row column">
            <div className="setting-label-line">
              <span>切词停顿秒数</span>
              <strong>{cfg.revealSeconds} 秒</strong>
            </div>
            <div className="number-control-row">
              <div className="quick-nums">
                {[0, 1, 2, 3, 5].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`quick-num-btn ${cfg.revealSeconds === sec ? "active" : ""}`}
                    onClick={() => onUpdateDriving({ revealSeconds: sec })}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
              <div className="stepper-box">
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      revealSeconds: clampNumber(
                        cfg.revealSeconds - 1,
                        DRIVING_LIMITS.revealSeconds.min,
                        DRIVING_LIMITS.revealSeconds.max
                      )
                    })
                  }
                  aria-label="减少切词停顿"
                >
                  −
                </button>
                <input
                  type="number"
                  min={DRIVING_LIMITS.revealSeconds.min}
                  max={DRIVING_LIMITS.revealSeconds.max}
                  value={cfg.revealSeconds}
                  onChange={(e) =>
                    onUpdateDriving({
                      revealSeconds: clampNumber(
                        Number(e.target.value),
                        DRIVING_LIMITS.revealSeconds.min,
                        DRIVING_LIMITS.revealSeconds.max
                      )
                    })
                  }
                  aria-label="自定义切词停顿秒数"
                />
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({
                      revealSeconds: clampNumber(
                        cfg.revealSeconds + 1,
                        DRIVING_LIMITS.revealSeconds.min,
                        DRIVING_LIMITS.revealSeconds.max
                      )
                    })
                  }
                  aria-label="增加切词停顿"
                >
                  +
                </button>
              </div>
            </div>
          </div>

          <div className="setting-row column">
            <div className="setting-label-line">
              <span>播放语速</span>
              <strong>{cfg.speechRate.toFixed(2)}x</strong>
            </div>
            <div className="number-control-row">
              <div className="quick-nums">
                {[0.75, 0.9, 1.0, 1.1, 1.25].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    className={`quick-num-btn ${cfg.speechRate === rate ? "active" : ""}`}
                    onClick={() => onUpdateDriving({ speechRate: rate })}
                  >
                    {rate.toFixed(2)}x
                  </button>
                ))}
              </div>
              <div className="stepper-box">
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({ speechRate: clampRate(cfg.speechRate - 0.05) })
                  }
                  aria-label="减慢语速"
                >
                  −
                </button>
                <input
                  type="number"
                  min={DRIVING_LIMITS.speechRate.min}
                  max={DRIVING_LIMITS.speechRate.max}
                  step={0.05}
                  value={cfg.speechRate}
                  onChange={(e) =>
                    onUpdateDriving({ speechRate: clampRate(Number(e.target.value)) })
                  }
                  aria-label="自定义播放语速"
                />
                <button
                  type="button"
                  className="stepper-btn"
                  onClick={() =>
                    onUpdateDriving({ speechRate: clampRate(cfg.speechRate + 0.05) })
                  }
                  aria-label="加快语速"
                >
                  +
                </button>
              </div>
            </div>
            <input
              type="range"
              min={DRIVING_LIMITS.speechRate.min}
              max={DRIVING_LIMITS.speechRate.max}
              step={0.05}
              value={cfg.speechRate}
              onChange={(e) => onUpdateDriving({ speechRate: clampRate(Number(e.target.value)) })}
            />
          </div>

          <label className="setting-row">
            <span>朗读中文释义</span>
            <input
              type="checkbox"
              checked={cfg.speakZh}
              onChange={(e) => onUpdateDriving({ speakZh: e.target.checked })}
            />
          </label>

          <label className="setting-row">
            <span>朗读英文例句</span>
            <input
              type="checkbox"
              checked={cfg.speakExample}
              onChange={(e) => onUpdateDriving({ speakExample: e.target.checked })}
            />
          </label>

          <label className="setting-row">
            <span>队列播完自动循环</span>
            <input
              type="checkbox"
              checked={cfg.loopQueue}
              onChange={(e) => onUpdateDriving({ loopQueue: e.target.checked })}
            />
          </label>

          <div className="setting-row column">
            <span>播放页左下角快捷打标按钮</span>
            <div className="chip-row">
              {state.tags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  className={`chip tag-chip color-${tag.color} ${
                    cfg.quickTagId === tag.id ? "active" : ""
                  }`}
                  onClick={() => onUpdateDriving({ quickTagId: tag.id })}
                >
                  <span className="tag-dot" />
                  {tag.name}
                </button>
              ))}
            </div>
          </div>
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
