import './FreeComposer.css';
import './PageComposerDetail.css';
import {
  onlineManager,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { WishDetail } from '../api/generated/models/WishDetail';
import type { WishUpdate } from '../api/generated/models/WishUpdate';
import { authorSummaryQueryKeys } from '../client/authorSummaryConsumers';
import { assertOnlineWrite, isClientOnline } from '../client/connectivity';
import { planListTitle } from '../client/discreetPlans';
import {
  clientProblemKind,
  normalizeClientError,
} from '../client/problemDetails';
import { createReferenceApis } from '../client/referenceFlow';
import { planContentsSentence, restingPlanQuery } from '../client/restingPlan';
import {
  appRoutePath,
  MEMORY_CREATE_ROUTE,
  PLAN_CREATE_ROUTE,
  planDetailPath,
  wishDetailPath,
} from '../client/routes';
import {
  planningIfMatch,
  type SharedPlanningApis,
} from '../client/sharedPlanning';
import type { SharedWishNavigationState } from '../client/sharedWishDraft';
import { useTaskOrigin } from '../client/taskOrigin';
import { useWishMediaDraft } from '../client/useWishMediaDraft';
import { useWishShare } from '../client/useWishShare';
import { isHiddenDuringGame } from '../client/wishConcealment';
import { useProposedSchedule } from '../client/wishDateProposal';
import {
  sameWishFacts,
  type WishFacts,
  wishFacts,
  wishFactsBody,
} from '../client/wishFacts';
import { wishJourneyStage, wishPlanDateLabel } from '../client/wishJourney';
import {
  mergeSharedWishDraft,
  releaseTakenSharedWishDraft,
  type SharedWishMerge,
  sharedWishConflicts,
  takeSharedWishDraftOnce,
  wishMediaOf,
} from '../client/wishLinkPhoto';
import { useTranslation } from '../i18n';
import { AddActionButton } from './AddAction';
import type { ContextTagEditorHandle } from './ContextTagEditor';
import { ContextTagList } from './ContextTagList';
import { ExpandableDescription } from './ExpandableDescription';
import {
  ItemDeleteSheet,
  ItemMenuOption,
  ItemMenuSheet,
  ItemMenuTrigger,
  leaveItemMenu,
} from './ItemActions';
import { PageHeader } from './PageHeader';
import {
  PlanningDiscardSheet,
  usePlanningEditorLifecycle,
} from './PlanningEditorLifecycle';
import { ProblemState } from './ProblemState';
import {
  RestingPlanAgainSheet,
  RestingPlanDeleteSheet,
  RestingPlanRow,
} from './RestingPlan';
import type { ShortTaskSheetHandle } from './ShortTaskSheet';
import { TaskBackButton } from './TaskBackButton';
import { UiState } from './UiState';
import { WishComposer } from './WishComposer';
import { WishDateProposalAction } from './WishDateProposalAction';
import { WishFactList } from './WishFactsEditor';
import { HiddenWishNotice } from './WishGameConcealment';
import { WishJourneyPath } from './WishJourney';
import { WishLinkRow } from './WishLinkRow';
import { WishPhotoGallery } from './WishPhotoGallery';
import { WishReminderAction } from './WishReminderAction';
import { WishRepeatSheet } from './WishRepeatSheet';
import { WishShareMergeSheet } from './WishShareMergeSheet';
import './SharedPlanningPages.css';
import './PlanningReference.css';

async function apiCall<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    throw await normalizeClientError(error);
  }
}

export function WishProductPage({
  accountId,
  accessToken,
  apiBaseUrl,
  apis,
  spaceId,
}: {
  accessToken?: string;
  accountId?: string;
  apiBaseUrl?: string;
  apis: SharedPlanningApis;
  spaceId: string;
}) {
  const { t, i18n } = useTranslation();
  const { wishId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { captureOrigin, requestReturn, resolveOrigin } = useTaskOrigin();
  const taskState = location.state as { taskOriginKey?: unknown } | null;
  const originKey = taskState?.taskOriginKey;
  const queryClient = useQueryClient();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteSheet = useRef<ShortTaskSheetHandle>(null);
  const menuSheet = useRef<ShortTaskSheetHandle>(null);
  const [repeatOpen, setRepeatOpen] = useState(false);
  const repeatTrigger = useRef<HTMLButtonElement>(null);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [againOpen, setAgainOpen] = useState(false);
  const [confirmRestingDelete, setConfirmRestingDelete] = useState(false);
  const [reminderAt, setReminderAt] = useState<Date | null>(null);
  const [editSnapshot, setEditingWish] = useState<WishDetail | null>(null);
  const editingWish =
    editSnapshot &&
    editSnapshot.id === wishId &&
    editSnapshot.spaceId === spaceId
      ? editSnapshot
      : null;
  const isEditing = editingWish !== null;
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editFacts, setEditFacts] = useState<WishFacts>({});
  const [tagDraftDirty, setTagDraftDirty] = useState(false);
  const tagEditor = useRef<ContextTagEditorHandle>(null);
  const referenceApis = useMemo(
    () => createReferenceApis(apiBaseUrl ?? '', accessToken ?? ''),
    [apiBaseUrl, accessToken],
  );
  const wishMedia = useWishMediaDraft({
    apis: referenceApis,
    apiBaseUrl,
    accessToken,
    accountId,
    spaceId,
    resourceKey: 'wish-edit',
  });
  const clearWishMedia = wishMedia.clear;
  const wishShare = useWishShare(apiBaseUrl ?? '');
  const replaceWishPhoto = useRef(wishMedia.replacePhoto);
  replaceWishPhoto.current = wishMedia.replacePhoto;
  const [pendingSharedPhoto, setPendingSharedPhoto] = useState<File | null>(
    null,
  );
  // Content shared into eimir. from another app: it waits for the couple's
  // choice and only ever fills the editor; Save is what writes it.
  const shareState =
    location.state as Partial<SharedWishNavigationState> | null;
  const shareKey =
    shareState?.wishShareMode === 'add' &&
    typeof shareState.wishShareKey === 'string'
      ? shareState.wishShareKey
      : undefined;
  const [shared, setShared] = useState(() =>
    shareKey
      ? takeSharedWishDraftOnce(
          JSON.stringify([apiBaseUrl, accountId, spaceId]),
          shareKey,
        )
      : null,
  );
  const [mergeOpen, setMergeOpen] = useState(false);
  const editFocus = useRef<HTMLDivElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const backLinkRef = useRef<HTMLButtonElement>(null);
  // "Plan now" on a date idea or a wish round that is already a Wish opens
  // the plan editor with this wish linked and the suggestion prefilled;
  // nothing is saved before the couple confirms.
  const [convertDraft] = useState(
    () => resolveOrigin(originKey)?.planningConvertDraft,
  );

  const key = authorSummaryQueryKeys.wishDetail(spaceId, wishId);
  const online = useSyncExternalStore(
    onlineManager.subscribe,
    isClientOnline,
    () => true,
  );

  const wishWriteKey = ['wish-write', spaceId, wishId] as const;
  const otherWritePending =
    useIsMutating({ mutationKey: wishWriteKey, exact: true }) > 0;
  const writesPending = otherWritePending;
  const editDirty = Boolean(
    editingWish &&
      (editTitle !== editingWish.title ||
        editDescription !== (editingWish.description ?? '') ||
        tagDraftDirty ||
        !sameWishFacts(editFacts, wishFacts(editingWish.facts)) ||
        wishMedia.dirty ||
        editTags.length !== (editingWish.tags?.length ?? 0) ||
        editTags.some((tag, index) => tag !== editingWish.tags?.[index])),
  );
  const editorLifecycle = usePlanningEditorLifecycle({
    isActive: isEditing,
    isDirty: editDirty,
    isPending: writesPending,
    initialFocusRef: editFocus,
    restoreFocusRef: menuTrigger,
    onEscape: () => Boolean(document.querySelector('dialog[open]')),
    onClose: () => {
      setEditingWish(null);
      clearWishMedia();
    },
  });

  const wishQuery = useQuery({
    queryKey: key,
    queryFn: () => {
      if (!wishId) throw new Error('Missing Wish route parameter.');
      return apiCall(() => apis.wishes.getWish({ spaceId, wishId }));
    },
    enabled: Boolean(wishId),
    retry: false,
  });

  const restingQuery = useQuery({
    ...restingPlanQuery(apis, spaceId, wishId),
    enabled: Boolean(wishId && wishQuery.data?.hasRestingPlan),
  });
  const resting = wishQuery.data?.hasRestingPlan
    ? (restingQuery.data ?? null)
    : null;

  // A pending date proposal is the first suggestion wherever this Wish becomes
  // a Plan; a date the couple already chose for the Plan goes first.
  const proposed = useProposedSchedule(
    wishQuery.data?.status === 'OPEN' && wishId && accountId && apiBaseUrl
      ? { api: apis.wishes, apiBaseUrl, accountId, spaceId, wishId }
      : null,
    // Read with the open wish, so Plan offers the proposed day at once.
    true,
  );

  const updateMutation = useMutation({
    mutationKey: wishWriteKey,
    networkMode: 'always',
    mutationFn: ({
      wish,
      update,
    }: {
      wish: WishDetail;
      update: WishUpdate;
    }) => {
      assertOnlineWrite();
      return apiCall(() =>
        apis.wishes.updateWish({
          spaceId,
          wishId: wish.id,
          ifMatch: planningIfMatch(wish),
          wishUpdate: update,
        }),
      );
    },
    onSuccess: async (wish) => {
      await queryClient.invalidateQueries({
        queryKey: ['context-tags', spaceId],
      });
      queryClient.setQueryData(key, wish);
      await queryClient.invalidateQueries({
        queryKey: ['m5-s3', 'wishes', spaceId],
      });
      editorLifecycle.closeConfirmed();
    },
  });

  const deleteMutation = useMutation({
    mutationKey: wishWriteKey,
    networkMode: 'always',
    mutationFn: (wish: WishDetail) => {
      assertOnlineWrite();
      return apiCall(() =>
        apis.wishes.deleteWish({
          spaceId,
          wishId: wish.id,
          ifMatch: planningIfMatch(wish),
          // Deleting the resting Plan needs the version the couple was shown.
          ...(resting ? { restingPlanVersion: resting.plan.version } : {}),
        }),
      );
    },
    onError: () => {
      void wishQuery.refetch();
      if (resting) void restingQuery.refetch();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['context-tags', spaceId],
      });
      await queryClient.invalidateQueries({
        queryKey: ['m5-s3', 'wishes', spaceId],
      });
      deleteSheet.current?.closeForNavigation(() => {
        queryClient.removeQueries({ queryKey: key });
        navigate(`${appRoutePath('plan')}#wishes`, { replace: true });
      });
    },
  });

  function isWishWritePending() {
    return (
      queryClient.isMutating({ mutationKey: wishWriteKey, exact: true }) > 0
    );
  }

  const wishStatus = wishQuery.data?.status;
  // A suggestion to plan this wish (date idea, wish round) opens the plan
  // editor straight away.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the wish is known.
  useEffect(() => {
    if (!convertDraft || wishStatus !== 'OPEN') return;
    // Replaces this page, so Back from the editor does not land here again.
    openPlanEditor(convertDraft, true);
  }, [wishStatus]);

  /** Opens the editor on a Wish, optionally with shared content merged in. */
  function beginEditing(target: WishDetail, merge?: SharedWishMerge): boolean {
    if (isWishWritePending()) return false;
    updateMutation.reset();
    setEditTitle(target.title);
    setEditDescription(merge ? merge.description : (target.description ?? ''));
    setEditTags(target.tags ?? []);
    setEditFacts(wishFacts(target.facts));
    setTagDraftDirty(false);
    wishMedia.reset(wishMediaOf(target));
    if (merge?.linkUrl) wishMedia.setLinkUrl(merge.linkUrl);
    setPendingSharedPhoto(merge?.photo ?? null);
    setEditingWish(target);
    return true;
  }
  const beginEditingRef = useRef(beginEditing);
  beginEditingRef.current = beginEditing;

  const sharedTarget = wishQuery.data;
  useEffect(() => {
    if (!shared || !sharedTarget || isEditing) return;
    if (!sharedTarget.capabilities.canEdit) {
      releaseTakenSharedWishDraft();
      setShared(null);
      return;
    }
    const existing = wishMediaOf(sharedTarget);
    const conflicts = sharedWishConflicts(existing, shared);
    if (conflicts.link || conflicts.photo) {
      setMergeOpen(true);
      return;
    }
    const merge = mergeSharedWishDraft(
      { description: sharedTarget.description ?? '', media: existing },
      shared,
      conflicts,
    );
    if (beginEditingRef.current(sharedTarget, merge)) {
      releaseTakenSharedWishDraft();
      setShared(null);
    }
  }, [shared, sharedTarget, isEditing]);

  useEffect(() => {
    if (!isEditing || !pendingSharedPhoto) return;
    const file = pendingSharedPhoto;
    // Upload after the editor state settled, so the reset above cannot drop it.
    const timer = window.setTimeout(() => {
      replaceWishPhoto.current(file);
      setPendingSharedPhoto(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isEditing, pendingSharedPhoto]);

  if (!wishId) {
    return (
      <UiState
        kind="error"
        title={t('states.unknown.title')}
        body={t('states.unknown.body')}
      />
    );
  }
  if (wishQuery.isLoading) {
    return <UiState kind="loading" title={t('m5s3.wish.loading')} />;
  }
  if (wishQuery.error) {
    return (
      <ProblemState
        error={wishQuery.error}
        onRetry={() => void wishQuery.refetch()}
      />
    );
  }
  const wish = wishQuery.data;
  if (!wish) return null;

  function submitEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = editTitle.trim();
    if (!editingWish || !title || isWishWritePending()) return;
    if (wishMedia.blocked) return;
    const tags = tagEditor.current?.commitDraft();
    if (!tags) return;
    const description = editDescription.trim() || null;
    updateMutation.mutate({
      wish: editingWish,
      update: {
        title,
        tags,
        ...(sameWishFacts(editFacts, wishFacts(editingWish.facts))
          ? {}
          : { facts: wishFactsBody(editFacts) }),
        ...(description !== (editingWish.description ?? null)
          ? { description }
          : {}),
        ...wishMedia.patch(),
      },
    });
  }

  function startEdit() {
    if (wish) beginEditing(wish);
  }

  function openPlanEditor(
    draft: { title?: string; description?: string; plannedOn?: string } = {},
    replace = false,
  ) {
    if (!wish || !accountId || !apiBaseUrl) return;
    const continuationOriginKey = captureOrigin({
      planningSegment: 'wishes',
      selectedKey: wish.id,
    });
    // A pending date proposal is the first suggestion for the Plan's day.
    const plannedOn = draft.plannedOn || proposed.date || undefined;
    navigate(PLAN_CREATE_ROUTE, {
      replace,
      state: {
        ...(continuationOriginKey
          ? { taskOriginKey: continuationOriginKey }
          : {}),
        sourceWish: {
          id: wish.id,
          spaceId,
          accountId,
          instance: apiBaseUrl,
          draft: { ...draft, ...(plannedOn ? { plannedOn } : {}) },
        },
      },
    });
  }

  /** `completeOnSave`: "We did it", the saved moment marks the wish experienced. */
  function openMemoryComposer(completeOnSave = false) {
    if (!wish) return;
    const continuationOriginKey = captureOrigin({
      planningSegment: 'wishes',
      selectedKey: wish.id,
    });
    // The moment that fulfilled the wish is linked to it once it is saved.
    navigate(MEMORY_CREATE_ROUTE, {
      state: {
        ...(continuationOriginKey
          ? { taskOriginKey: continuationOriginKey }
          : {}),
        sourceWish: {
          id: wish.id,
          title: wish.title,
          spaceId,
          accountId,
          instance: apiBaseUrl,
          ...(completeOnSave ? { completeOnSave: true } : {}),
        },
      },
    });
  }

  const backButton = (
    <TaskBackButton
      inline
      type="button"
      ref={backLinkRef}
      className="back-link tertiary"
      onClick={() => requestReturn(originKey, `${appRoutePath('plan')}#wishes`)}
    >
      {t(resolveOrigin(originKey) ? 'common.back' : 'm5s3.common.back')}
    </TaskBackButton>
  );

  // #2158 H: an open Wish detective game hides this wish from the reader;
  // the server sent a placeholder without content and refuses every write.
  if (isHiddenDuringGame(wish)) {
    return (
      <div className="page planning-page wish-detail page-composer-detail">
        <PageHeader
          variant="composer"
          before={backButton}
          title={t('m5s3.wish.detailEyebrow')}
        />
        <HiddenWishNotice wish={wish} />
      </div>
    );
  }

  if (editingWish) {
    return (
      <WishComposer
        key={editingWish.id}
        wishId={editingWish.id}
        title={editTitle}
        description={editDescription}
        tags={editTags}
        facts={editFacts}
        tagEditorRef={tagEditor}
        media={{
          draft: wishMedia,
          spaceId,
          apiBaseUrl,
          accessToken,
          accountId,
        }}
        focusRef={editFocus}
        disabled={writesPending}
        saving={updateMutation.isPending}
        onTitleChange={setEditTitle}
        onDescriptionChange={setEditDescription}
        onTagsChange={setEditTags}
        onFactsChange={setEditFacts}
        onTagDraftChange={setTagDraftDirty}
        onSubmit={submitEdit}
        onClose={editorLifecycle.requestClose}
      >
        {updateMutation.error ? (
          <ProblemState
            error={updateMutation.error}
            onRetry={
              clientProblemKind(updateMutation.error) === 'conflict'
                ? () => {
                    void wishQuery.refetch().then(({ data, error }) => {
                      if (data && !error) {
                        setEditingWish((current) =>
                          current === editingWish
                            ? { ...editingWish, version: data.version }
                            : current,
                        );
                      }
                    });
                  }
                : undefined
            }
          />
        ) : null}
        <PlanningDiscardSheet
          open={editorLifecycle.showDiscardConfirm}
          onKeepEditing={editorLifecycle.keepEditing}
          onDiscard={editorLifecycle.discard}
        />
      </WishComposer>
    );
  }

  return (
    <div className="page planning-page wish-detail page-composer-detail">
      <PageHeader
        variant="composer"
        before={backButton}
        title={t('m5s3.wish.detailEyebrow')}
        action={
          wish.capabilities.canEdit || wish.capabilities.canDelete ? (
            <ItemMenuTrigger
              triggerRef={menuTrigger}
              label={t('m5s3.wish.menu')}
              open={menuOpen}
              onOpen={() => setMenuOpen(true)}
            />
          ) : undefined
        }
      />
      <h2 className="detail-content-title">{wish.title}</h2>
      <WishLinkRow className="wish-detail-link" url={wish.linkUrl} />
      {wish.photoAttachmentId ? (
        <WishPhotoGallery
          wishId={wish.id}
          photoAttachmentId={wish.photoAttachmentId}
          spaceId={spaceId}
          apiBaseUrl={apiBaseUrl}
          accessToken={accessToken}
        />
      ) : null}

      <WishJourneyPath
        className="wish-detail-journey"
        stage={wishJourneyStage(wish)}
      />
      {wish.status === 'PLANNED' && wish.plan ? (
        <Link
          className="button-link button-link-primary wish-detail-plan-action"
          to={planDetailPath(wish.plan.id)}
        >
          {(() => {
            const date = wishPlanDateLabel(wish.plan);
            return date
              ? t('wishJourney.openPlanOn', { date })
              : t('wishJourney.openPlan');
          })()}
        </Link>
      ) : null}

      {resting ? (
        <RestingPlanRow
          resting={resting}
          wishId={wish.id}
          apis={apis}
          spaceId={spaceId}
          apiBaseUrl={apiBaseUrl}
          accessToken={accessToken}
        />
      ) : wish.hasRestingPlan && restingQuery.error ? (
        <ProblemState
          error={restingQuery.error}
          onRetry={() => void restingQuery.refetch()}
        />
      ) : null}
      {wish.description ? (
        <div className="page-reading planen-section planen-section-content">
          <ExpandableDescription
            text={wish.description}
            previewApi={apis.linkPreviews}
            spaceId={spaceId}
            scope={JSON.stringify([apiBaseUrl, accountId, wish.id])}
            offline={!online}
          />
        </div>
      ) : null}
      <WishFactList facts={wishFacts(wish.facts)} />
      <ContextTagList tags={wish.tags} />
      {wish.status === 'OPEN' && accountId && apiBaseUrl ? (
        <WishReminderAction
          key={`${apiBaseUrl}:${accountId}:${spaceId}:${wish.id}`}
          accountId={accountId}
          apiBaseUrl={apiBaseUrl}
          spaceId={spaceId}
          wishId={wish.id}
          api={apis.wishes}
          open={reminderOpen}
          onOpenChange={setReminderOpen}
          onSavedChange={setReminderAt}
          restoreFocusRef={menuTrigger}
        />
      ) : null}
      {wish.status === 'OPEN' && accountId && apiBaseUrl ? (
        <WishDateProposalAction
          key={JSON.stringify([apiBaseUrl, accountId, spaceId, wish.id])}
          accountId={accountId}
          apiBaseUrl={apiBaseUrl}
          api={apis.wishes}
          online={online}
          spaceId={spaceId}
          wishId={wish.id}
          writesPending={writesPending}
          onAccept={(planId) =>
            navigate(planDetailPath(planId), {
              replace: true,
              state: resolveOrigin(originKey)
                ? { taskOriginKey: originKey }
                : undefined,
            })
          }
        />
      ) : null}
      <div className="planning-detail-grid">
        {wish.status === 'COMPLETED' ? (
          <section className="planning-subsection wish-completed-section">
            <p>{t('m5s3.wish.completedBody')}</p>
            {wish.capabilities.canEdit ? (
              <>
                <AddActionButton
                  ref={repeatTrigger}
                  className="wish-repeat-action"
                  label={t('wishRepeat.action')}
                  icon="sparkle"
                  disabled={writesPending}
                  onClick={() => setRepeatOpen(true)}
                />
                <WishRepeatSheet
                  key={wish.id}
                  apis={apis}
                  spaceId={spaceId}
                  source={wish}
                  open={repeatOpen}
                  restoreFocusRef={repeatTrigger}
                  onClose={() => setRepeatOpen(false)}
                  onDone={(result, handle) =>
                    handle.closeForNavigation(() => {
                      setRepeatOpen(false);
                      navigate(
                        result.planId
                          ? planDetailPath(result.planId)
                          : wishDetailPath(result.wish.id),
                      );
                    })
                  }
                />
              </>
            ) : null}
          </section>
        ) : null}
      </div>

      <ItemMenuSheet
        open={menuOpen}
        title={t('m5s3.wish.detailEyebrow')}
        restoreFocusRef={menuTrigger}
        sheetRef={menuSheet}
        onClose={() => setMenuOpen(false)}
      >
        {wish.status === 'OPEN' &&
        wish.capabilities.canEdit &&
        accountId &&
        apiBaseUrl &&
        !resting &&
        !wish.hasRestingPlan ? (
          <ItemMenuOption
            icon="kalender"
            title={t('m5s3.wish.planAction')}
            hint={t('m5s3.wish.planHint')}
            disabled={writesPending}
            onClick={() =>
              leaveItemMenu(
                menuSheet,
                () => openPlanEditor(),
                () => setMenuOpen(false),
              )
            }
          />
        ) : null}
        {wish.status === 'OPEN' && wish.capabilities.canEdit ? (
          <ItemMenuOption
            icon="momente"
            title={t('m5s3.wish.experiencedAction')}
            hint={t('m5s3.wish.experiencedHint')}
            disabled={writesPending}
            onClick={() =>
              leaveItemMenu(
                menuSheet,
                () => openMemoryComposer(true),
                () => setMenuOpen(false),
              )
            }
          />
        ) : null}
        {resting && wish.status === 'OPEN' && wish.capabilities.canEdit ? (
          <ItemMenuOption
            icon="kalender"
            title={t('restingPlan.again.action')}
            hint={t('restingPlan.again.hint')}
            disabled={writesPending}
            onClick={() => {
              if (isWishWritePending()) return;
              setMenuOpen(false);
              setAgainOpen(true);
            }}
          />
        ) : null}
        {wish.capabilities.canEdit ? (
          <ItemMenuOption
            icon="pen"
            title={t('common.edit')}
            disabled={writesPending}
            onClick={() =>
              leaveItemMenu(menuSheet, startEdit, () => setMenuOpen(false))
            }
          />
        ) : null}
        {apiBaseUrl ? (
          <ItemMenuOption
            icon="external-link"
            title={t(wishShare.labelKey)}
            onClick={() => {
              setMenuOpen(false);
              void wishShare.share(wish.id);
            }}
          />
        ) : null}
        {wish.status === 'OPEN' && accountId && apiBaseUrl ? (
          <ItemMenuOption
            icon="benachrichtigungen"
            title={t(
              reminderAt
                ? 'm5s3.wish.reminder.edit'
                : 'm5s3.wish.reminder.action',
            )}
            hint={
              reminderAt
                ? t('m5s3.wish.reminder.scheduled', {
                    date: new Intl.DateTimeFormat(i18n.resolvedLanguage, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    }).format(reminderAt),
                  })
                : undefined
            }
            onClick={() => {
              setMenuOpen(false);
              setReminderOpen(true);
            }}
          />
        ) : null}
        {resting && wish.capabilities.canEdit ? (
          <ItemMenuOption
            icon="trash"
            danger
            title={t('restingPlan.delete.menu')}
            disabled={writesPending}
            onClick={() => {
              if (isWishWritePending()) return;
              setMenuOpen(false);
              setConfirmRestingDelete(true);
            }}
          />
        ) : null}
        {wish.capabilities.canDelete ? (
          <ItemMenuOption
            icon="trash"
            danger
            title={t(resting ? 'restingPlan.wishDelete.menu' : 'common.delete')}
            hint={resting ? t('restingPlan.wishDelete.hint') : undefined}
            disabled={writesPending}
            onClick={() => {
              if (isWishWritePending()) return;
              setMenuOpen(false);
              deleteMutation.reset();
              setConfirmDelete(true);
            }}
          />
        ) : null}
      </ItemMenuSheet>

      {resting ? (
        <>
          <RestingPlanAgainSheet
            apis={apis}
            spaceId={spaceId}
            wish={wish}
            resting={resting}
            open={againOpen}
            proposed={proposed}
            restoreFocusRef={menuTrigger}
            onClose={() => setAgainOpen(false)}
            onRestored={(plan) =>
              navigate(planDetailPath(plan.id), {
                replace: true,
                state: resolveOrigin(originKey)
                  ? { taskOriginKey: originKey }
                  : undefined,
              })
            }
          />
          <RestingPlanDeleteSheet
            apis={apis}
            spaceId={spaceId}
            wish={wish}
            resting={resting}
            open={confirmRestingDelete}
            restoreFocusRef={menuTrigger}
            onClose={() => setConfirmRestingDelete(false)}
          />
        </>
      ) : null}
      {shared && wish.capabilities.canEdit ? (
        <WishShareMergeSheet
          open={mergeOpen}
          conflicts={sharedWishConflicts(wishMediaOf(wish), shared)}
          existingLink={wish.linkUrl ?? null}
          sharedLink={shared.linkUrl ?? null}
          onConfirm={(replace) => {
            const merge = mergeSharedWishDraft(
              {
                description: wish.description ?? '',
                media: wishMediaOf(wish),
              },
              shared,
              replace,
            );
            setMergeOpen(false);
            if (beginEditing(wish, merge)) {
              releaseTakenSharedWishDraft();
              setShared(null);
            }
          }}
          onCancel={() => {
            setMergeOpen(false);
            releaseTakenSharedWishDraft();
            setShared(null);
          }}
        />
      ) : null}

      <ItemDeleteSheet
        sheetRef={deleteSheet}
        open={confirmDelete}
        title={t('m5s3.common.deleteHeading')}
        body={
          resting
            ? t('restingPlan.wishDelete.body', {
                title: planListTitle(resting.plan, t),
                contents: planContentsSentence(resting.contents, t),
              })
            : t('m5s3.wish.deleteConsequence')
        }
        confirmLabel={t('m5s3.common.confirmDelete')}
        pendingLabel={t('common.deleting')}
        pending={deleteMutation.isPending}
        error={deleteMutation.error}
        restoreFocusRef={menuTrigger}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          if (!isWishWritePending()) deleteMutation.mutate(wish);
        }}
      />
    </div>
  );
}
