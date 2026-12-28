import { useEffect, useLayoutEffect, useRef, type ClipboardEvent, type DragEvent, type KeyboardEvent, type RefObject } from "react";
import type { RuntimeSnapshot } from "@alamelu-pi/session-driver/runtime-types";
import type { ComposerAttachment, NewThreadEnvironment, ReadAttachments, WorkspaceRecord } from "./desktop-state";
import { AlameluPiLogoMark, ArrowUpIcon, PlusIcon } from "./icons";
import { fitComposerTextarea } from "./composer-height";
import { requestNativePickedAttachments } from "./tauri-native-attachments";
import {
  MODEL_OPTIONS_EMPTY_TITLE,
  type ComposerSlashCommand,
  type ComposerSlashCommandSection,
  type ComposerSlashOption,
  type ComposerSlashOptionEmptyState,
} from "./composer-commands";
import { ComposerSurface } from "./composer-surface";
import { ModelOnboardingNoticeBanner } from "./model-onboarding-notice";
import type { ModelOnboardingState, ModelOnboardingSettingsSection } from "./model-onboarding";
import type { ModelPreset } from "./model-presets";
import { ModelPresetsBar } from "./model-presets-bar";
import { ModelSelector } from "./model-selector";
import { isNoRepositoryWorkspace } from "./workspace-roots";

interface NewThreadViewProps {
  readonly workspaces: readonly WorkspaceRecord[];
  readonly selectedWorkspaceId: string;
  readonly runtime?: RuntimeSnapshot;
  readonly environment: NewThreadEnvironment;
  readonly prompt: string;
  readonly attachments: readonly ComposerAttachment[];
  readonly lastError?: string;
  readonly lastErrorDetail?: string;
  readonly worktreesUnsupported?: boolean;
  /** The thread is being created from this draft, which can't be changed meanwhile. */
  readonly starting?: boolean;
  /** Its files are still being read. */
  readonly held?: boolean;
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly thinkingLevel: string | undefined;
  readonly modelOnboarding: ModelOnboardingState;
  readonly composerRef: RefObject<HTMLTextAreaElement | null>;
  readonly activeSlashCommand?: ComposerSlashCommand;
  readonly activeSlashCommandMeta?: string;
  readonly slashSections: readonly ComposerSlashCommandSection[];
  readonly slashOptions: readonly ComposerSlashOption[];
  readonly selectedSlashCommand?: ComposerSlashCommand;
  readonly selectedSlashOption?: ComposerSlashOption;
  readonly showSlashMenu: boolean;
  readonly showSlashOptionMenu: boolean;
  readonly slashOptionEmptyState?: ComposerSlashOptionEmptyState;
  readonly showMentionMenu: boolean;
  readonly mentionOptions: readonly string[];
  readonly selectedMentionIndex: number;
  readonly onChangePrompt: (prompt: string) => void;
  readonly onSelectEnvironment: (environment: NewThreadEnvironment) => void;
  readonly onSelectWorkspace: (workspaceId: string) => void;
  readonly onPickWorkspace: () => void;
  readonly presets: readonly ModelPreset[];
  readonly onApplyPreset: (preset: ModelPreset) => void;
  readonly onSetPresets: (presets: readonly ModelPreset[]) => void;
  readonly onSetModel: (provider: string, modelId: string) => void;
  readonly onSetThinking: (level: string) => void;
  readonly onOpenModelSettings: (section: ModelOnboardingSettingsSection) => void;
  readonly onComposerKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onComposerPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  readonly onComposerDrop: (event: DragEvent<HTMLDivElement>) => void;
  readonly onClearSlashCommand: () => void;
  readonly onSelectSlashCommand: (command: ComposerSlashCommand) => void;
  readonly onSelectSlashOption: (option: ComposerSlashOption) => void;
  readonly onSelectMention: (filePath: string) => void;
  readonly onAddAttachments: (files: File[]) => void;
  readonly onPickAttachments: (picking: Promise<ReadAttachments>) => void;
  readonly onRemoveAttachment: (attachmentId: string) => void;
  readonly onSubmit: () => void;
}

const NEW_WORKSPACE_OPTION_VALUE = "__new_workspace__";

export function NewThreadView({
  workspaces,
  selectedWorkspaceId,
  runtime,
  environment,
  prompt,
  attachments,
  lastError,
  lastErrorDetail,
  worktreesUnsupported,
  starting,
  held,
  provider,
  modelId,
  thinkingLevel,
  modelOnboarding,
  composerRef,
  activeSlashCommand,
  activeSlashCommandMeta,
  slashSections,
  slashOptions,
  selectedSlashCommand,
  selectedSlashOption,
  showSlashMenu,
  showSlashOptionMenu,
  slashOptionEmptyState,
  showMentionMenu,
  mentionOptions,
  selectedMentionIndex,
  onChangePrompt,
  onSelectEnvironment,
  onSelectWorkspace,
  onPickWorkspace,
  presets,
  onApplyPreset,
  onSetPresets,
  onSetModel,
  onSetThinking,
  onOpenModelSettings,
  onComposerKeyDown,
  onComposerPaste,
  onComposerDrop,
  onClearSlashCommand,
  onSelectSlashCommand,
  onSelectSlashOption,
  onSelectMention,
  onAddAttachments,
  onPickAttachments,
  onRemoveAttachment,
  onSubmit,
}: NewThreadViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workspace = workspaces.find((entry) => entry.id === selectedWorkspaceId);

  useEffect(() => {
    composerRef.current?.focus();
  }, [composerRef]);

  useLayoutEffect(() => {
    const composer = composerRef.current;
    if (!composer) {
      return;
    }

    fitComposerTextarea(composer, 220);
  }, [composerRef, prompt]);

  if (!workspace) {
    return (
      <section className="canvas canvas--empty">
        <div className="empty-panel">
          <div className="session-header__eyebrow">New thread</div>
          <h1>Open a folder to begin</h1>
          <p>Select a repository from the sidebar first, then start a local or worktree-backed thread.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="canvas canvas--new-thread">
      <div className="new-thread">
        <div className="new-thread__hero">
          <div className="new-thread__logo" data-testid="new-thread-logo">
            <AlameluPiLogoMark />
          </div>
          <h1 className="new-thread__title">Alamelu Pi</h1>
          <label className="new-thread__workspace-picker">
            <span className="sr-only">Repository</span>
            <select
              className="new-thread__workspace"
              value={workspace.id}
              disabled={starting}
              onChange={(event) => {
                if (event.target.value === NEW_WORKSPACE_OPTION_VALUE) {
                  onPickWorkspace();
                  return;
                }
                onSelectWorkspace(event.target.value);
              }}
            >
              {[...workspaces].sort((a, b) => Number(isNoRepositoryWorkspace(a)) - Number(isNoRepositoryWorkspace(b))).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {isNoRepositoryWorkspace(entry) ? "Others ( No Workspace )" : entry.name}
                </option>
              ))}
              <option value={NEW_WORKSPACE_OPTION_VALUE}>New Workspace...</option>
            </select>
          </label>
        </div>

        <div className="new-thread__composer composer">
          <div className="conversation conversation--composer">
            <ComposerSurface
              lastError={lastError}
              lastErrorDetail={lastErrorDetail}
              activeSlashCommand={activeSlashCommand}
              activeSlashCommandMeta={activeSlashCommandMeta}
              topNotice={(
                <ModelOnboardingNoticeBanner notice={modelOnboarding.notice} onOpenSettings={onOpenModelSettings} />
              )}
              queuedMessages={[]}
              composerDraft={prompt}
              setComposerDraft={onChangePrompt}
              composerRef={composerRef}
              locked={starting}
              attachments={attachments}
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
              onEditQueuedMessage={() => undefined}
              onCancelQueuedEdit={() => undefined}
              onRemoveQueuedMessage={() => undefined}
              onSteerQueuedMessage={() => undefined}
              onRemoveAttachment={onRemoveAttachment}
              onSelectSlashCommand={onSelectSlashCommand}
              onSelectSlashOption={onSelectSlashOption}
              showMentionMenu={showMentionMenu}
              mentionOptions={mentionOptions}
              selectedMentionIndex={selectedMentionIndex}
              onSelectMention={onSelectMention}
              textareaLabel="New thread prompt"
              textareaTestId="new-thread-composer"
              textareaClassName="new-thread__textarea"
              textareaPlaceholder="Ask Alamelu Pi anything, use / for commands and skills"
              footer={(
                <NewThreadComposerFooter
                  runtime={runtime}
                  environment={environment}
                  worktreeDisabled={workspace.specialKind === "no-repository" || worktreesUnsupported === true}
                  worktreeUnsupported={worktreesUnsupported === true}
                  starting={starting === true}
                  held={held === true}
                  provider={provider}
                  modelId={modelId}
                  thinkingLevel={thinkingLevel}
                  modelOnboarding={modelOnboarding}
                  hasContent={Boolean(prompt.trim() || attachments.length > 0)}
                  fileInputRef={fileInputRef}
                  onSelectEnvironment={onSelectEnvironment}
                  presets={presets}
                  onApplyPreset={onApplyPreset}
                  onSetPresets={onSetPresets}
                  onSetModel={onSetModel}
                  onSetThinking={onSetThinking}
                  onAddAttachments={onAddAttachments}
                  onPickAttachments={onPickAttachments}
                  onSubmit={onSubmit}
                />
              )}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

interface NewThreadComposerFooterProps {
  readonly runtime?: RuntimeSnapshot;
  readonly environment: NewThreadEnvironment;
  readonly worktreeDisabled: boolean;
  readonly worktreeUnsupported?: boolean;
  readonly starting?: boolean;
  readonly held?: boolean;
  readonly provider: string | undefined;
  readonly modelId: string | undefined;
  readonly thinkingLevel: string | undefined;
  readonly modelOnboarding: ModelOnboardingState;
  readonly hasContent: boolean;
  readonly fileInputRef: RefObject<HTMLInputElement | null>;
  readonly onSelectEnvironment: (environment: NewThreadEnvironment) => void;
  readonly presets: readonly ModelPreset[];
  readonly onApplyPreset: (preset: ModelPreset) => void;
  readonly onSetPresets: (presets: readonly ModelPreset[]) => void;
  readonly onSetModel: (provider: string, modelId: string) => void;
  readonly onSetThinking: (level: string) => void;
  readonly onAddAttachments: (files: File[]) => void;
  readonly onPickAttachments: (picking: Promise<ReadAttachments>) => void;
  readonly onSubmit: () => void;
}

function NewThreadComposerFooter({
  runtime,
  environment,
  worktreeDisabled,
  worktreeUnsupported,
  starting,
  held,
  provider,
  modelId,
  thinkingLevel,
  modelOnboarding,
  hasContent,
  fileInputRef,
  onSelectEnvironment,
  presets,
  onApplyPreset,
  onSetPresets,
  onSetModel,
  onSetThinking,
  onAddAttachments,
  onPickAttachments,
  onSubmit,
}: NewThreadComposerFooterProps) {
  return (
    <>
      <div className="composer__footer">
        <div className="composer__footer-row">
          <div className="composer__hint new-thread__hint">
            <div className="new-thread__environment-group">
              <button
                className={`new-thread__environment ${environment === "local" ? "new-thread__environment--active" : ""}`}
                type="button"
                disabled={starting}
                onClick={() => onSelectEnvironment("local")}
              >
                <span>Local</span>
              </button>
              <button
                className={`new-thread__environment ${environment === "worktree" ? "new-thread__environment--active" : ""}`}
                type="button"
                disabled={worktreeDisabled || starting}
                title={worktreeUnsupported ? "Not available in this build" : undefined}
                onClick={() => onSelectEnvironment("worktree")}
              >
                <span>Worktree</span>
              </button>
            </div>
            <span className="new-thread__hint-separator">·</span>
            <ModelSelector
              runtime={runtime}
              provider={provider}
              modelId={modelId}
              thinkingLevel={thinkingLevel}
              disabled={starting}
              showEmptyModelControl
              unselectedModelLabel={modelOnboarding.unselectedModelLabel}
              emptyModelLabel={MODEL_OPTIONS_EMPTY_TITLE}
              emptyModelTitle={modelOnboarding.emptyModelTitle}
              onSetModel={onSetModel}
              onSetThinking={onSetThinking}
            />
            <ModelPresetsBar
              presets={presets}
              runtime={runtime}
              provider={provider}
              modelId={modelId}
              thinkingLevel={thinkingLevel}
              disabled={starting}
              onApply={onApplyPreset}
              onChange={onSetPresets}
            />
          </div>

          <div className="composer__actions">
            <input
              ref={fileInputRef}
              hidden
              type="file"
              multiple
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                if (files.length > 0) {
                  onAddAttachments(files);
                }
                event.currentTarget.value = "";
              }}
            />
            <button
              aria-label="Attach files"
              title="Attach"
              className="icon-button composer__attach"
              type="button"
              disabled={starting}
              onClick={() => {
                onPickAttachments(
                  requestNativePickedAttachments().then((picked) => {
                    if (!picked) fileInputRef.current?.click();
                    return picked ?? { attachments: [], refused: [] };
                  }),
                );
              }}
            >
              <PlusIcon />
            </button>
            <button
              aria-label="Start thread"
              className="button button--primary button--cta-icon"
              type="button"
              disabled={!hasContent || modelOnboarding.requiresModelSelection || starting || held}
              onClick={onSubmit}
            >
              <ArrowUpIcon />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
