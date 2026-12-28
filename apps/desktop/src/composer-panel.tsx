import { type ClipboardEvent, type Dispatch, type DragEvent, type KeyboardEvent, type RefObject, type SetStateAction } from "react";
import type { SessionUsage } from "@alamelu-pi/session-driver";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import type { ComposerAttachment, QueuedComposerMessage, SessionRecord } from "./desktop-state";
import { ArrowUpIcon, PlusIcon, StopSquareIcon } from "./icons";
import type {
  ComposerSlashCommand,
  ComposerSlashCommandSection,
  ComposerSlashOption,
  ComposerSlashOptionEmptyState,
} from "./composer-commands";
import { ComposerSurface } from "./composer-surface";
import type { FailedRun } from "./continue-after-failure";
import { ContinueOffer } from "./continue-offer";
import { ModelOnboardingNoticeBanner } from "./model-onboarding-notice";
import type { ModelOnboardingState, ModelOnboardingSettingsSection } from "./model-onboarding";
import type { ModelPreset } from "./model-presets";
import { ModelPresetsBar } from "./model-presets-bar";
import { ModelSelector } from "./model-selector";
import { ThreadUsageLine } from "./thread-usage-line";
import type { ExtensionDockModel } from "./extension-session-ui";

interface ComposerPanelProps {
  readonly selectedSession: SessionRecord;
  readonly lastError?: string;
  readonly runtime?: RuntimeSnapshot;
  readonly usage?: SessionUsage;
  readonly activeSlashCommand?: ComposerSlashCommand;
  readonly activeSlashCommandMeta?: string;
  readonly composerDraft: string;
  readonly setComposerDraft: Dispatch<SetStateAction<string>>;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  readonly runningLabel: string;
  readonly attachments: readonly ComposerAttachment[];
  readonly queuedMessages: readonly QueuedComposerMessage[];
  /** False when the driver cannot edit, remove or re-mode queued messages (the RPC driver). */
  readonly canEditQueuedMessages?: boolean;
  readonly editingQueuedMessageId?: string;
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly thinkingLevel: string | undefined;
  readonly slashSections: readonly ComposerSlashCommandSection[];
  readonly slashOptions: readonly ComposerSlashOption[];
  readonly selectedSlashCommand?: ComposerSlashCommand;
  readonly selectedSlashOption?: ComposerSlashOption;
  readonly showSlashMenu: boolean;
  readonly showSlashOptionMenu: boolean;
  readonly slashOptionEmptyState?: ComposerSlashOptionEmptyState;
  readonly onClearSlashCommand: () => void;
  readonly onComposerKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onComposerPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  readonly onComposerDrop: (event: DragEvent<HTMLDivElement>) => void;
  readonly onPickAttachments: () => void;
  readonly onRemoveAttachment: (attachmentId: string) => void;
  readonly onEditQueuedMessage: (messageId: string) => void;
  readonly onCancelQueuedEdit: () => void;
  readonly onRemoveQueuedMessage: (messageId: string) => void;
  readonly onSteerQueuedMessage: (messageId: string) => void;
  readonly onSelectSlashCommand: (command: ComposerSlashCommand) => void;
  readonly onSelectSlashOption: (option: ComposerSlashOption) => void;
  readonly lastErrorDetail?: string;
  readonly busy?: boolean;
  readonly presets: readonly ModelPreset[];
  /** Nothing is sent now: a model, a level or files for this thread are on their way, or pi is still opening it. */
  readonly sendingHeld: boolean;
  readonly onApplyPreset: (preset: ModelPreset) => void;
  readonly onSetPresets: (presets: readonly ModelPreset[]) => void;
  readonly onSetModel: (provider: string, modelId: string) => void;
  readonly onSetThinking: (level: string) => void;
  /** The last run failed for a reason another model could get around. */
  readonly failedRun?: FailedRun;
  readonly onContinue: (provider: string, modelId: string, thinkingLevel?: string) => void;
  readonly modelOnboarding: ModelOnboardingState;
  readonly onOpenModelSettings: (section: ModelOnboardingSettingsSection) => void;
  readonly onSubmit: () => void;
  readonly onSubmitSteer: () => void;
  readonly showMentionMenu: boolean;
  readonly mentionOptions: readonly string[];
  readonly selectedMentionIndex: number;
  readonly onSelectMention: (filePath: string) => void;
  readonly extensionDock?: ExtensionDockModel;
  readonly extensionDockExpanded: boolean;
  readonly onToggleExtensionDock: () => void;
}

export function ComposerPanel({
  selectedSession,
  lastError,
  runtime,
  usage,
  activeSlashCommand,
  activeSlashCommandMeta,
  composerDraft,
  setComposerDraft,
  composerRef,
  runningLabel,
  attachments,
  queuedMessages,
  canEditQueuedMessages = true,
  editingQueuedMessageId,
  provider,
  modelId,
  thinkingLevel,
  slashSections,
  slashOptions,
  selectedSlashCommand,
  selectedSlashOption,
  showSlashMenu,
  showSlashOptionMenu,
  slashOptionEmptyState,
  onClearSlashCommand,
  onComposerKeyDown,
  onComposerPaste,
  onComposerDrop,
  onPickAttachments,
  onRemoveAttachment,
  onEditQueuedMessage,
  onCancelQueuedEdit,
  onRemoveQueuedMessage,
  onSteerQueuedMessage,
  onSelectSlashCommand,
  onSelectSlashOption,
  lastErrorDetail,
  busy,
  presets,
  sendingHeld,
  onApplyPreset,
  onSetPresets,
  onSetModel,
  onSetThinking,
  failedRun,
  onContinue,
  modelOnboarding,
  onOpenModelSettings,
  onSubmit,
  onSubmitSteer,
  showMentionMenu,
  mentionOptions,
  selectedMentionIndex,
  onSelectMention,
  extensionDock: _extensionDock,
  extensionDockExpanded: _extensionDockExpanded,
  onToggleExtensionDock: _onToggleExtensionDock,
}: ComposerPanelProps) {
  const isRunning = selectedSession.status === "running";
  const elapsedLabel = isRunning ? runningLabel : "";
  const hasComposerInput = composerDraft.trim().length > 0 || attachments.length > 0;
  const primaryActionIsStop = isRunning && !hasComposerInput;
  const steerVisible = isRunning && hasComposerInput && !modelOnboarding.requiresModelSelection;

  return (
    <footer className="composer">
      <div className="conversation conversation--composer">
        {failedRun && !isRunning ? (
          <ContinueOffer
            failed={failedRun}
            presets={presets}
            runtime={runtime}
            contextTokens={usage?.context?.tokens}
            disabled={busy}
            onContinue={onContinue}
          />
        ) : null}
        <ComposerSurface
          lastError={lastError}
      lastErrorDetail={lastErrorDetail}
          activeSlashCommand={activeSlashCommand}
          activeSlashCommandMeta={activeSlashCommandMeta}
          topNotice={(
            <ModelOnboardingNoticeBanner notice={modelOnboarding.notice} onOpenSettings={onOpenModelSettings} />
          )}
          composerDraft={composerDraft}
          setComposerDraft={setComposerDraft}
          composerRef={composerRef}
          attachments={attachments}
          queuedMessages={queuedMessages}
          canEditQueuedMessages={canEditQueuedMessages}
          editingQueuedMessageId={editingQueuedMessageId}
          slashSections={slashSections}
          slashOptions={slashOptions}
          selectedSlashCommand={selectedSlashCommand}
          selectedSlashOption={selectedSlashOption}
          showSlashMenu={showSlashMenu}
          showSlashOptionMenu={showSlashOptionMenu}
          slashOptionEmptyState={slashOptionEmptyState}
          onClearSlashCommand={onClearSlashCommand}
          onComposerKeyDown={onComposerKeyDown}
          onComposerPaste={onComposerPaste}
          onComposerDrop={onComposerDrop}
          onRemoveAttachment={onRemoveAttachment}
          onEditQueuedMessage={onEditQueuedMessage}
          onCancelQueuedEdit={onCancelQueuedEdit}
          onRemoveQueuedMessage={onRemoveQueuedMessage}
          onSteerQueuedMessage={onSteerQueuedMessage}
          onSelectSlashCommand={onSelectSlashCommand}
          onSelectSlashOption={onSelectSlashOption}
          showMentionMenu={showMentionMenu}
          mentionOptions={mentionOptions}
          selectedMentionIndex={selectedMentionIndex}
          onSelectMention={onSelectMention}
          textareaLabel="Composer"
          textareaTestId="composer"
          textareaPlaceholder="Ask pi to inspect the repo, run a fix, or continue the current thread..."
          footer={(
            <div className="composer__footer">
              <div className="composer__footer-row">
                <div className="composer__status">
                  <span className="composer__hint">
                    {isRunning
                      ? `Enter to queue · ${window.piApp?.platform === "darwin" ? "Cmd" : "Ctrl"}+Enter to steer`
                      : "Enter to send · Shift+Enter for newline"}
                    {" · "}
                    <ModelSelector
                      runtime={runtime}
                      provider={provider}
                      modelId={modelId}
                      thinkingLevel={thinkingLevel}
                      disabled={isRunning}
                      unselectedModelLabel={modelOnboarding.unselectedModelLabel}
                      emptyModelTitle={modelOnboarding.emptyModelTitle}
                      busy={busy}
                      onSetModel={onSetModel}
                      onSetThinking={onSetThinking}
                    />
                    <ModelPresetsBar
                      key={selectedSession.id}
                      presets={presets}
                      runtime={runtime}
                      provider={provider}
                      modelId={modelId}
                      thinkingLevel={thinkingLevel}
                      contextTokens={usage?.context?.tokens}
                      disabled={isRunning || busy}
                      onApply={onApplyPreset}
                      onChange={onSetPresets}
                    />
                  </span>
                  <span className="composer__elapsed" aria-live="off">{elapsedLabel}</span>
                </div>
                <div className="composer__actions">
                  <button
                    aria-label="Attach files"
                    title="Attach"
                    className="icon-button composer__attach"
                    type="button"
                    onClick={onPickAttachments}
                  >
                    <PlusIcon />
                  </button>
                  {steerVisible ? (
                    <button
                      className="button composer__steer"
                      type="button"
                      onClick={onSubmitSteer}
                    >
                      Steer
                    </button>
                  ) : null}
                  <button
                    aria-label={primaryActionIsStop ? "Stop run" : "Send message"}
                    className="button button--primary button--cta-icon"
                    data-testid="send"
                    type="button"
                    disabled={
                      !primaryActionIsStop &&
                      ((!composerDraft.trim() && attachments.length === 0) || modelOnboarding.requiresModelSelection || sendingHeld)
                    }
                    onClick={onSubmit}
                  >
                    {primaryActionIsStop ? <StopSquareIcon /> : <ArrowUpIcon />}
                  </button>
                </div>
              </div>
              <ThreadUsageLine runtime={runtime} usage={usage} />
            </div>
          )}
        />
      </div>
    </footer>
  );
}
