import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PersonInfo, TaskPrerequisite, TrackedItem } from '../src/types.ts';
import {
  buildPrerequisiteSummaryModel,
  buildUnifiedPrerequisites,
  formatDependentCountLabel,
  hasConfirmedCircularDependency,
  toPersianDigits,
} from '../src/utils/dependencyPresentation.ts';

function makePerson(id: string, displayName: string, handle: string): PersonInfo {
  return {
    id,
    displayName,
    handle,
    avatarUrl: null,
  };
}

function makePrereq(
  overrides: Partial<TaskPrerequisite> & Pick<TaskPrerequisite, 'id' | 'label' | 'status'>,
): TaskPrerequisite {
  return {
    refType: 'issue',
    refNumber: 1,
    refOwner: 'matrica-org',
    refRepoName: 'matrica-control',
    refUrl: 'https://github.com/matrica-org/matrica-control/issues/1',
    canonicalKey: null,
    linkedItemId: null,
    source: 'issue_body',
    fromCodeReview: false,
    notedBy: null,
    notedAt: null,
    sourcePrNumber: null,
    ...overrides,
  };
}

function makeItem(
  overrides: Partial<TrackedItem> & Pick<TrackedItem, 'id' | 'repoId' | 'repoName' | 'title'>,
): TrackedItem {
  return {
    kind: 'issue',
    number: 1,
    url: `https://github.com/matrica-org/${overrides.repoName}/issues/${overrides.number ?? 1}`,
    repoOwner: 'matrica-org',
    projectStatus: 'In progress',
    priority: null,
    labels: [],
    assignees: [],
    author: null,
    linkedPrs: [],
    prerequisites: [],
    pendingKind: 'implementation',
    pendingCategory: 'implementation',
    waitingOn: [],
    requestersWaiting: [],
    requestedBy: [],
    waitingSummary: 'منتظر پیاده‌سازی',
    requesterContext: null,
    externalWaitingOn: [],
    blockingItems: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    waitingSince: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 2 dependencyPresentation — summary formatting & counts invariant', () => {
  it('handles no prerequisites cleanly without empty placeholder segments', () => {
    const model = buildPrerequisiteSummaryModel({
      total: 0,
      completed: 0,
      unresolved: 0,
      unknown: 0,
    });

    assert.equal(model.allCompleted, false);
    assert.equal(model.collapsedSegments.length, 0);
    assert.equal(model.compactSegments.length, 0);
    assert.equal(model.ariaSummary, '');
  });

  it('formats mixed unresolved, unknown, and completed states with exact Persian copy and proportions', () => {
    const model = buildPrerequisiteSummaryModel({
      total: 9,
      unresolved: 3,
      unknown: 1,
      completed: 5,
    });

    assert.equal(model.allCompleted, false);
    assert.deepEqual(
      model.collapsedSegments.map((s) => ({ kind: s.kind, text: s.text })),
      [
        { kind: 'open', text: '۳ پیش‌نیاز باز' },
        { kind: 'unknown', text: '۱ نامشخص' },
        { kind: 'done', text: '۵ تکمیل‌شده' },
      ],
    );
    assert.deepEqual(
      model.compactSegments.map((s) => ({ kind: s.kind, text: s.text })),
      [
        { kind: 'open', text: '۳ پیش‌نیاز باز' },
        { kind: 'unknown', text: '۱ نامشخص' },
      ],
    );
    assert.equal(
      Math.round(model.progress.completedPct + model.progress.unresolvedPct + model.progress.unknownPct),
      100,
    );
  });

  it('shows completion message ONLY when all prerequisites are done and none are unknown', () => {
    const allDone = buildPrerequisiteSummaryModel({
      total: 4,
      completed: 4,
      unresolved: 0,
      unknown: 0,
    });
    assert.equal(allDone.allCompleted, true);
    assert.equal(allDone.collapsedSegments[0]?.text, 'تمام پیش‌نیازها تکمیل شده‌اند');
    assert.equal(allDone.compactSegments[0]?.text, 'تمام پیش‌نیازها تکمیل شده‌اند');

    // When unknown prerequisites exist alongside completed ones, NEVER imply all complete!
    const donePlusUnknown = buildPrerequisiteSummaryModel({
      total: 5,
      completed: 4,
      unresolved: 0,
      unknown: 1,
    });
    assert.equal(donePlusUnknown.allCompleted, false);
    assert.ok(
      !donePlusUnknown.ariaSummary.includes('تمام پیش‌نیازها تکمیل شده‌اند'),
      'unknown prerequisites must never allow all-completed message',
    );
    assert.deepEqual(
      donePlusUnknown.collapsedSegments.map((s) => s.text),
      ['۱ پیش‌نیاز نامشخص', '۴ تکمیل‌شده'],
    );
    assert.deepEqual(
      donePlusUnknown.compactSegments.map((s) => s.text),
      ['۱ پیش‌نیاز نامشخص'],
    );
  });

  it('formats downstream dependent count label quietly in Persian', () => {
    assert.equal(formatDependentCountLabel(0), '');
    assert.equal(formatDependentCountLabel(2), '۲ کار وابسته به این مورد');
    assert.equal(toPersianDigits(12), '۱۲');
  });
});

describe('Phase 2 dependencyPresentation — unification, assignee vs reviewer, PRs, and cycles', () => {
  it('unifies prerequisites and externalWaitingOn without duplicates and distinguishes issue assignee from next-action reviewer', () => {
    const ali = makePerson('u-ali', 'علی', '@ali');
    const sara = makePerson('u-sara', 'سارا', '@sara');

    const prereqIssue = makeItem({
      id: 'item-ctrl-84',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 84,
      title: 'پیاده‌سازی endpoint احراز هویت OAuth2 در matrica-control',
      assignees: [ali],
      waitingOn: [sara],
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      linkedPrs: [
        {
          id: 'pr-91',
          number: 91,
          title: 'feat(auth): add OAuth2 token introspection',
          url: 'https://github.com/matrica-org/matrica-control/pull/91',
          repoOwner: 'matrica-org',
          repoName: 'matrica-control',
          state: 'OPEN',
          isDraft: false,
          reviewDecision: 'REVIEW_REQUIRED',
          author: ali,
          requestedReviewers: [sara],
          reviews: [],
          latestCommitAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const targetItem = makeItem({
      id: 'item-gw-55',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 55,
      title: 'اتصال gateway به سرویس auth',
      prerequisites: [
        makePrereq({
          id: 'p-open-84',
          label: prereqIssue.title,
          refType: 'issue',
          refNumber: 84,
          refRepoName: 'matrica-control',
          canonicalKey: 'matrica-org/matrica-control:issue:84',
          linkedItemId: prereqIssue.id,
          status: 'open',
          waitingOn: [sara],
          pendingKind: 'code_review',
        }),
        makePrereq({
          id: 'p-unknown-101',
          label: 'تنظیم firewall در سرویس خارجی خارج از برد',
          refType: 'issue',
          refNumber: 101,
          refRepoName: 'external-ops',
          canonicalKey: 'matrica-org/external-ops:issue:101',
          status: 'unknown',
        }),
        makePrereq({
          id: 'p-done-12',
          label: 'تعریف schema اولیه پایگاه داده',
          refType: 'issue',
          refNumber: 12,
          refRepoName: 'matrica-control',
          canonicalKey: 'matrica-org/matrica-control:issue:12',
          status: 'done',
        }),
      ],
      externalWaitingOn: [
        {
          id: 'ext-1',
          person: sara,
          pendingKind: 'code_review',
          pendingCategory: 'code_review',
          summary: 'منتظر Code Review',
          targetKind: 'issue',
          targetItemId: prereqIssue.id,
          targetOwner: 'matrica-org',
          targetRepoName: 'matrica-control',
          targetNumber: 84,
          targetCanonicalKey: 'matrica-org/matrica-control:issue:84',
          targetTitle: prereqIssue.title,
          targetUrl: prereqIssue.url,
          prNumber: 91,
          prOwner: 'matrica-org',
          prRepoName: 'matrica-control',
          prUrl: 'https://github.com/matrica-org/matrica-control/pull/91',
          relation: 'prerequisite',
          waitingSince: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const itemsById = new Map<string, TrackedItem>([
      [prereqIssue.id, prereqIssue],
      [targetItem.id, targetItem],
    ]);

    const unified = buildUnifiedPrerequisites(targetItem, { itemsById });

    // Strict canonical count consistency — zero duplication with externalWaitingOn
    assert.deepEqual(unified.counts, { total: 3, completed: 1, unresolved: 1, unknown: 1 });
    assert.equal(unified.open.length, 1);
    assert.equal(unified.unknown.length, 1);
    assert.equal(unified.done.length, 1);
    assert.equal(unified.transitiveWaitingEntries.length, 0);

    // Next-action responsible person is Sara (reviewer), distinct from issue assignee Ali
    const openEntry = unified.open[0];
    assert.deepEqual(
      openEntry.nextActionPeople.map((p) => p.id),
      ['u-sara'],
    );
    assert.equal(openEntry.nextActionRoleLabel, 'ریویوئر');
    assert.deepEqual(
      openEntry.distinctIssueAssignees.map((p) => p.id),
      ['u-ali'],
    );
    assert.equal(openEntry.actionableStatusLabel, 'Code Review');

    // Implementation PR #91 is preserved cleanly as supporting info, not duplicated as a prerequisite
    assert.equal(openEntry.supportingPrs.length, 1);
    assert.equal(openEntry.supportingPrs[0].number, 91);
  });

  it('detects confirmed circular dependencies and handles large prerequisite lists consistently', () => {
    const largePrereqs: TaskPrerequisite[] = [
      ...Array.from({ length: 12 }, (_, idx) =>
        makePrereq({
          id: `open-${idx}`,
          label: `پیش‌نیاز باز شماره ${idx + 1} برای سرویس matrica-gateway`,
          refNumber: idx + 10,
          status: 'open',
          isCircular: idx === 0,
        }),
      ),
      ...Array.from({ length: 4 }, (_, idx) =>
        makePrereq({
          id: `unk-${idx}`,
          label: `مورد نامشخص ${idx + 1}`,
          refNumber: idx + 50,
          status: 'unknown',
        }),
      ),
      ...Array.from({ length: 9 }, (_, idx) =>
        makePrereq({
          id: `done-${idx}`,
          label: `مورد تکمیل‌شده ${idx + 1}`,
          refNumber: idx + 80,
          status: 'done',
        }),
      ),
    ];

    const item = makeItem({
      id: 'item-large',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      title: 'بازطراحی کامل pipeline همگام‌سازی multi-region sync engine با پشتیبانی از fallback',
      prerequisites: largePrereqs,
      dependencyCycles: [['matrica-org/matrica-gateway:issue:1', 'matrica-org/matrica-control:issue:10', 'matrica-org/matrica-gateway:issue:1']],
    });

    assert.equal(hasConfirmedCircularDependency(item), true);

    const unified = buildUnifiedPrerequisites(item);
    assert.deepEqual(unified.counts, { total: 25, unresolved: 12, unknown: 4, completed: 9 });
    assert.equal(unified.open.length, 12);
    assert.equal(unified.unknown.length, 4);
    assert.equal(unified.done.length, 9);
    assert.equal(unified.open[0].isCircular, true);
    assert.equal(unified.hasCircular, true);
  });
});

describe('Phase 2 UI rendering verification — all 10 required scenarios', () => {
  it('verifies collapsed row, expanded hierarchy, compact mode, circular warning, large lists, and drawer unification', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { tsImport } = await import('tsx/esm/api');
    const { IssueDependenciesStrip } = (await tsImport(
      '../src/components/IssueDependenciesStrip.tsx',
      import.meta.url,
    )) as typeof import('../src/components/IssueDependenciesStrip.tsx');
    const { ItemDetailDrawer } = (await tsImport(
      '../src/components/ItemDetailDrawer.tsx',
      import.meta.url,
    )) as typeof import('../src/components/ItemDetailDrawer.tsx');

    const ali = makePerson('u-ali', 'علی رضایی', '@ali');
    const sara = makePerson('u-sara', 'سارا احمدی', '@sara');

    // Scenario 1: No prerequisites & no dependents -> renders nothing (no empty placeholder)
    const emptyItem = makeItem({
      id: 'sc-empty',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      title: 'ایشوی بدون پیش‌نیاز',
    });
    const emptyHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, { item: emptyItem, density: 'detailed' }),
    );
    assert.equal(emptyHtml, '');

    // Scenario 2: One unresolved prerequisite
    const oneOpenItem = makeItem({
      id: 'sc-one-open',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      title: 'یک پیش‌نیاز باز',
      prerequisites: [
        makePrereq({ id: 'o1', label: 'تکمیل API', status: 'open', refNumber: 10 }),
      ],
    });
    const oneOpenHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, { item: oneOpenItem, density: 'detailed' }),
    );
    assert.ok(oneOpenHtml.includes('۱ پیش‌نیاز باز'));
    assert.ok(!oneOpenHtml.includes('role="img"'), 'single prerequisite should not show segmented progress bar');

    // Scenario 3 & 4: All prerequisites completed -> subtle success text
    const allDoneItem = makeItem({
      id: 'sc-all-done',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      title: 'همه پیش‌نیازها تکمیل شده‌اند',
      prerequisites: [
        makePrereq({ id: 'd1', label: 'کار ۱', status: 'done', refNumber: 1 }),
        makePrereq({ id: 'd2', label: 'کار ۲', status: 'done', refNumber: 2 }),
      ],
    });
    const allDoneHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, { item: allDoneItem, density: 'detailed' }),
    );
    assert.ok(allDoneHtml.includes('تمام پیش‌نیازها تکمیل شده‌اند'));
    assert.ok(allDoneHtml.includes('role="img"'), 'multiple prerequisites should show thin segmented progress bar');

    // Scenario 5: Mixed open, unknown, completed — collapsed & expanded + compact mode
    const prereqTarget = makeItem({
      id: 'ctrl-84',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      number: 84,
      title: 'توسعه سرویس OAuth2 و Token Refresh در matrica-control با پشتیبانی RTL و فارسی طولانی',
      assignees: [ali],
      waitingOn: [sara],
      pendingKind: 'code_review',
      pendingCategory: 'code_review',
      linkedPrs: [
        {
          id: 'pr-91',
          number: 91,
          title: 'feat(oauth): refresh token rotation',
          url: 'https://github.com/matrica-org/matrica-control/pull/91',
          repoOwner: 'matrica-org',
          repoName: 'matrica-control',
          state: 'OPEN',
          isDraft: false,
          reviewDecision: 'REVIEW_REQUIRED',
          author: ali,
          requestedReviewers: [sara],
          reviews: [],
          latestCommitAt: null,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    });

    const mixedItem = makeItem({
      id: 'sc-mixed',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      number: 55,
      title: 'یکپارچه‌سازی Gateway Auth Pipeline با سرویس matrica-control و مدیریت خطاهای شبکه',
      prerequisites: [
        makePrereq({
          id: 'm-open-1',
          label: prereqTarget.title,
          refNumber: 84,
          refRepoName: 'matrica-control',
          linkedItemId: prereqTarget.id,
          status: 'open',
          isCircular: true,
        }),
        makePrereq({ id: 'm-open-2', label: 'پیش‌نیاز باز ۲', refNumber: 85, status: 'open' }),
        makePrereq({ id: 'm-open-3', label: 'پیش‌نیاز باز ۳', refNumber: 86, status: 'open' }),
        makePrereq({ id: 'm-unk-1', label: 'پیش‌نیاز نامشخص خارج از پروژه', refNumber: 200, status: 'unknown' }),
        ...Array.from({ length: 5 }, (_, i) =>
          makePrereq({ id: `m-done-${i}`, label: `پیش‌نیاز تکمیل‌شده ${i + 1}`, refNumber: 300 + i, status: 'done' }),
        ),
      ],
      blockingItems: [
        {
          id: 'dep-1',
          kind: 'issue',
          number: 70,
          owner: 'matrica-org',
          repoName: 'matrica-ui',
          title: 'نمایش وضعیت لاگین در داشبورد',
          url: 'https://github.com/matrica-org/matrica-ui/issues/70',
        },
        {
          id: 'dep-2',
          kind: 'issue',
          number: 71,
          owner: 'matrica-org',
          repoName: 'matrica-ui',
          title: 'صفحه تنظیمات توکن',
          url: 'https://github.com/matrica-org/matrica-ui/issues/71',
        },
      ],
    });
    const itemsById = new Map<string, TrackedItem>([
      [prereqTarget.id, prereqTarget],
      [mixedItem.id, mixedItem],
    ]);

    const mixedCollapsedHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: mixedItem,
        density: 'detailed',
        itemsById,
      }),
    );
    assert.ok(mixedCollapsedHtml.includes('۳ پیش‌نیاز باز'));
    assert.ok(mixedCollapsedHtml.includes('۱ نامشخص'));
    assert.ok(mixedCollapsedHtml.includes('۵ تکمیل‌شده'));
    assert.ok(mixedCollapsedHtml.includes('وابستگی حلقوی'));
    assert.ok(mixedCollapsedHtml.includes('۲ کار وابسته به این مورد'));
    assert.ok(!mixedCollapsedHtml.includes('تمام پیش‌نیازها تکمیل شده‌اند'));

    // Compact mode preserves open + unknown + circular indicator without switching mode
    const mixedCompactHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: mixedItem,
        density: 'compact',
        itemsById,
      }),
    );
    assert.ok(mixedCompactHtml.includes('۳ پیش‌نیاز باز'));
    assert.ok(mixedCompactHtml.includes('۱ نامشخص'));
    assert.ok(mixedCompactHtml.includes('وابستگی حلقوی'));

    // Expanded inline hierarchy: A. در انتظار انجام (expanded), B. وضعیت نامشخص (visible), C. تکمیل‌شده (collapsed by default)
    const mixedExpandedHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: mixedItem,
        density: 'detailed',
        itemsById,
        defaultExpanded: true,
        onSelectItemById: () => {},
      }),
    );
    assert.ok(mixedExpandedHtml.includes('پیش‌نیازهای این کار'));
    assert.ok(mixedExpandedHtml.includes('در انتظار انجام'));
    assert.ok(mixedExpandedHtml.includes('وضعیت نامشخص'));
    assert.ok(mixedExpandedHtml.includes('تکمیل‌شده'));
    assert.ok(mixedExpandedHtml.includes('ریویوئر:'));
    assert.ok(mixedExpandedHtml.includes('سارا احمدی'));
    assert.ok(mixedExpandedHtml.includes('مسئول ایشو:'));
    assert.ok(mixedExpandedHtml.includes('علی رضایی'));
    assert.ok(mixedExpandedHtml.includes('PR #91'));
    assert.ok(mixedExpandedHtml.includes('جزئیات تسک'));
    // Inline rows must use container queries instead of viewport sm:flex-row
    assert.ok(mixedExpandedHtml.includes('@container'));
    assert.ok(mixedExpandedHtml.includes('@[680px]:flex-row'));
    assert.ok(mixedExpandedHtml.includes('data-prereq-layout="inline-responsive"'));
    // Completed items should be collapsed by default (not rendered in DOM when open/unknown exist)
    assert.ok(!mixedExpandedHtml.includes('پیش‌نیاز تکمیل‌شده 1'));
    // Downstream dependents are collapsed by default underneath
    assert.ok(mixedExpandedHtml.includes('۲ کار وابسته به این مورد'));
    assert.ok(!mixedExpandedHtml.includes('نمایش وضعیت لاگین در داشبورد'));

    // Scenario 6: Only downstream dependencies (no prerequisites)
    const onlyDepsItem = makeItem({
      id: 'sc-only-deps',
      repoId: 'r-ctrl',
      repoName: 'matrica-control',
      title: 'مورد دارای کار وابسته',
      blockingItems: mixedItem.blockingItems,
    });
    const onlyDepsHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, { item: onlyDepsItem, density: 'detailed' }),
    );
    assert.ok(onlyDepsHtml.includes('۲ کار وابسته به این مورد'));
    assert.ok(!onlyDepsHtml.includes('پیش‌نیاز'));

    // Scenario 8: Large prerequisite list renders real expandable action button, no static +N
    const largeOpenItem = makeItem({
      id: 'sc-large',
      repoId: 'r-gw',
      repoName: 'matrica-gateway',
      title: 'لیست بزرگ پیش‌نیازها',
      prerequisites: Array.from({ length: 12 }, (_, idx) =>
        makePrereq({ id: `lg-${idx}`, label: `پیش‌نیاز بزرگ ${idx + 1}`, refNumber: idx + 1, status: 'open' }),
      ),
    });
    const largeExpandedHtml = renderToStaticMarkup(
      React.createElement(IssueDependenciesStrip, {
        item: largeOpenItem,
        density: 'detailed',
        defaultExpanded: true,
      }),
    );
    assert.ok(largeExpandedHtml.includes('نمایش ۷ مورد دیگر'), 'should render interactive expand button for remaining 7 items');

    // Drawer verification: unified prerequisites appear immediately after primary info & next actor,
    // use dedicated stacked layout (never squeezed by viewport sm:flex-row), show repo-qualified
    // identifiers (e.g. Infra #23), and avoid redundant action labels.
    const { buildShortRepoNameMap } = await import('../src/utils/formatters.ts');
    const shortRepoNames = buildShortRepoNameMap([
      { id: 'r-infra', name: 'matrica-infra' },
      { id: 'r-ctrl', name: 'matrica-control' },
      { id: 'r-gw', name: 'matrica-gateway' },
    ]);

    const aliFakhimi = makePerson('u-af', 'Ali Fakhimi', '@alifakhimi');
    const infra23 = makeItem({
      id: 'item-infra-23',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 23,
      title: 'پیکربندی محیط production و تنظیم مانیتورینگ کلاستر اصلی',
      assignees: [aliFakhimi],
      waitingOn: [aliFakhimi],
      pendingKind: 'implementation',
      pendingCategory: 'implementation',
    });
    const infra13 = makeItem({
      id: 'item-infra-13',
      repoId: 'r-infra',
      repoName: 'matrica-infra',
      number: 13,
      title: 'آماده‌سازی استقرار نسخه نهایی روی سرور',
      prerequisites: [
        makePrereq({
          id: 'p-infra-23',
          label: infra23.title,
          refNumber: 23,
          refRepoName: 'matrica-infra',
          linkedItemId: infra23.id,
          status: 'open',
        }),
      ],
      blockingItems: mixedItem.blockingItems,
    });
    const infraItemsById = new Map<string, TrackedItem>([
      [infra13.id, infra13],
      [infra23.id, infra23],
      ...itemsById.entries(),
    ]);

    const drawerHtml = renderToStaticMarkup(
      React.createElement(ItemDetailDrawer, {
        item: infra13,
        itemsById: infraItemsById,
        shortRepoNames,
        onClose: () => {},
        onSelectItemById: () => {},
      }),
    );
    const nextActorIdx = drawerHtml.indexOf('منتظر اقدام چه کسی؟');
    const unifiedPrereqIdx = drawerHtml.indexOf('پیش‌نیازهای این کار');
    const downstreamIdx = drawerHtml.indexOf('۲ کار وابسته به این مورد');
    const linkedPrsIdx = drawerHtml.indexOf('Pull Requestهای مرتبط');
    assert.ok(nextActorIdx > 0 && unifiedPrereqIdx > nextActorIdx, 'prerequisites must appear after responsible person');
    assert.ok(downstreamIdx > unifiedPrereqIdx, 'downstream dependents must appear after prerequisites');
    assert.ok(linkedPrsIdx > downstreamIdx, 'linked PRs must be preserved after dependencies');
    assert.ok(!drawerHtml.includes('وابسته به اقدام در موارد دیگر'), 'legacy separate external waiting section must be unified');
    assert.ok(!drawerHtml.includes('پیش‌نیازهای انجام تسک'), 'legacy separate prerequisites section must be unified');
    // Fix #1: Drawer prerequisite row must use stacked full-width layout, not sm:flex-row
    assert.ok(drawerHtml.includes('data-prereq-layout="drawer-stacked"'));
    assert.ok(!drawerHtml.includes('sm:flex-row'), 'drawer prerequisite rows must never use viewport sm:flex-row');
    // Fix #4: Same-repo prerequisite shows repo-qualified identifier ("Infra #23") and no redundant action text
    assert.ok(drawerHtml.includes('Infra #23'), 'same-repo prerequisite must display repo-qualified identifier Infra #23');
    assert.ok(drawerHtml.includes('Ali Fakhimi'));
    assert.ok(!drawerHtml.includes('پیاده‌سازی توسط'), 'must not repeat implementation action label');

    // Fix #3: AllItemsTableView places prerequisites column directly after issue title while keeping all columns & sorting
    const { AllItemsTableView } = (await tsImport(
      '../src/components/AllItemsTableView.tsx',
      import.meta.url,
    )) as typeof import('../src/components/AllItemsTableView.tsx');
    const tableHtml = renderToStaticMarkup(
      React.createElement(AllItemsTableView, {
        items: [infra13, mixedItem],
        itemsById: infraItemsById,
        shortRepoNames,
        density: 'detailed',
        onSelectItem: () => {},
      }),
    );
    const issueColIdx = tableHtml.indexOf('ایشو / اولویت');
    const prereqColIdx = tableHtml.indexOf('پیش‌نیازها و PR');
    const statusColIdx = tableHtml.indexOf('>وضعیت<');
    const actorColIdx = tableHtml.indexOf('مسئول اقدام');
    const repoColIdx = tableHtml.indexOf('ریپازیتوری');
    const requesterColIdx = tableHtml.indexOf('منتظر نتیجه');
    const waitColIdx = tableHtml.indexOf('مدت انتظار');
    assert.ok(
      issueColIdx > 0 &&
        prereqColIdx > issueColIdx &&
        statusColIdx > prereqColIdx &&
        actorColIdx > statusColIdx &&
        repoColIdx > actorColIdx &&
        requesterColIdx > repoColIdx &&
        waitColIdx > requesterColIdx,
      'table must place prerequisites immediately after issue title while preserving all 7 columns',
    );
  });
});
