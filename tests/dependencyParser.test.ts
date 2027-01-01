import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalGitHubUrl,
  buildCanonicalResourceKey,
  extractGitHubRefs,
  extractLinkedIssuesFromPrText,
  extractLinkedIssuesWithClassificationFromPrText,
  extractLinkedPrsFromIssueText,
  extractPrerequisitesFromText,
  extractRelationshipsFromText,
  extractReverseDependencyTargetsFromIssueText,
  parseGitHubIssueOrPrUrl,
} from '../server/dependencyParser.ts';

describe('dependencyParser — canonical URL & Markdown link extraction (Bug 1: matrica-infra#13)', () => {
  it('preserves owner, repo, resource type, and number from exact matrica-infra#13 cross-repo PR URLs', () => {
    const body = `
## Prerequisites
- https://github.com/matricateam/matrica-control/pull/83
- https://github.com/matricateam/matrica-gateway/pull/54
`;
    const prereqs = extractPrerequisitesFromText({
      text: body,
      source: 'issue_body',
      fromCodeReview: false,
    });

    assert.equal(prereqs.length, 2);
    assert.deepEqual(prereqs[0].ref, {
      kind: 'pull_request',
      number: 83,
      owner: 'matricateam',
      repoName: 'matrica-control',
      rawUrl: 'https://github.com/matricateam/matrica-control/pull/83',
    });
    assert.deepEqual(prereqs[1].ref, {
      kind: 'pull_request',
      number: 54,
      owner: 'matricateam',
      repoName: 'matrica-gateway',
      rawUrl: 'https://github.com/matricateam/matrica-gateway/pull/54',
    });
  });

  it('prefers Markdown link destination over visible label and prevents duplicate or wrong-repo extraction', () => {
    const body = `
### Dependencies
- [#83](https://github.com/matricateam/matrica-control/pull/83)
- [PR #54](https://github.com/matricateam/matrica-gateway/pull/54)
- [matrica-infra#83](https://github.com/matricateam/matrica-control/pull/83)
- [matrica-gateway PR #54](https://github.com/matricateam/matrica-gateway/pull/54#discussion_r12345)
`;
    const refs = extractGitHubRefs(body);
    assert.equal(refs.length, 2);
    assert.deepEqual(
      refs.map((r) => `${r.owner}/${r.repoName}:${r.kind}:${r.number}`),
      [
        'matricateam/matrica-control:pull_request:83',
        'matricateam/matrica-gateway:pull_request:54',
      ],
    );
  });

  it('supports reference-style Markdown links, HTML anchors, and adjacent label+URL without duplicates', () => {
    const body = `
## Prerequisites
- [PR #83][ctrl-pr]
- <a href="https://github.com/matricateam/matrica-gateway/pull/54">PR #54</a>
- PR #83 (https://github.com/matricateam/matrica-control/pull/83)
- matrica-gateway#54: https://github.com/matricateam/matrica-gateway/pull/54

[ctrl-pr]: https://github.com/matricateam/matrica-control/pull/83
`;
    const refs = extractGitHubRefs(body);
    assert.equal(refs.length, 2);
    assert.deepEqual(
      refs.map((r) => `${r.owner}/${r.repoName}:${r.kind}:${r.number}`),
      [
        'matricateam/matrica-control:pull_request:83',
        'matricateam/matrica-gateway:pull_request:54',
      ],
    );
  });

  it('keeps distinct repositories with the same issue/PR number separate', () => {
    const text = `
- https://github.com/matricateam/matrica-control/pull/83
- https://github.com/matricateam/matrica-infra/issues/83
- https://github.com/other-org/matrica-control/pull/83
`;
    const refs = extractGitHubRefs(text);
    assert.equal(refs.length, 3);
    assert.deepEqual(
      refs.map((r) => `${r.owner}/${r.repoName}:${r.kind}:${r.number}`),
      [
        'matricateam/matrica-control:pull_request:83',
        'matricateam/matrica-infra:issue:83',
        'other-org/matrica-control:pull_request:83',
      ],
    );
  });

  it('ignores non-GitHub URL fragments, code blocks, and quoted lines', () => {
    assert.deepEqual(extractGitHubRefs('Depends on https://docs.example.com/setup#42'), []);

    const text = `
> Depends on #99
\`\`\`md
Depends on https://github.com/matricateam/matrica-control/issues/100
\`\`\`
`;
    const prereqs = extractPrerequisitesFromText({
      text,
      source: 'issue_body',
      fromCodeReview: false,
    });
    assert.equal(prereqs.length, 0);
  });

  it('parses canonical URLs and builds canonical keys consistently', () => {
    const parsed = parseGitHubIssueOrPrUrl(
      'https://github.com/matricateam/matrica-control/pull/83/files#diff-1',
    );
    assert.deepEqual(parsed, {
      owner: 'matricateam',
      repoName: 'matrica-control',
      kind: 'pull_request',
      number: 83,
      rawUrl: 'https://github.com/matricateam/matrica-control/pull/83',
    });

    const key = buildCanonicalResourceKey({
      owner: 'MatricaTeam',
      repo: 'Matrica-Control',
      resourceType: 'pull_request',
      number: 83,
    });
    assert.equal(key, 'matricateam/matrica-control:pull_request:83');
    assert.equal(
      buildCanonicalGitHubUrl({
        owner: 'matricateam',
        repo: 'matrica-control',
        resourceType: 'pull_request',
        number: 83,
      }),
      'https://github.com/matricateam/matrica-control/pull/83',
    );
  });
});

describe('dependencyParser — relationship classification & non-blocking exclusion', () => {
  it('distinguishes all 6 relationship categories without treating ordinary/related mentions as blockers', () => {
    const issueBody = `
## Prerequisites
- https://github.com/matricateam/matrica-control/pull/83

## Blocks
- matrica-infra#13

## Linked PRs
- https://github.com/matricateam/matrica-gateway/pull/54

## Related Issues
- Related to matricateam/matrica-agent#29

## Notes
See #101 for historical context.
Maybe check unknown-repo#77 later.
`;
    const rels = extractRelationshipsFromText({
      text: issueBody,
      subjectKind: 'issue',
      source: 'issue_body',
    });

    const byKind = (kind: string) =>
      rels.filter((r) => r.kind === kind).map((r) => `${r.ref.repoName || ''}#${r.ref.number}`);

    assert.deepEqual(byKind('confirmed_prerequisite'), ['matrica-control#83']);
    assert.deepEqual(byKind('dependent_issue'), ['matrica-infra#13']);
    assert.deepEqual(byKind('implementation_pr'), ['matrica-gateway#54']);
    assert.deepEqual(byKind('related_issue'), ['matrica-agent#29']);
    assert.deepEqual(byKind('ordinary_reference'), ['#101']);
    assert.deepEqual(byKind('unknown_relationship'), ['unknown-repo#77']);

    // Confirmed prerequisites must ONLY include matrica-control#83 (not Blocks/Linked/Related/Notes)
    const prereqs = extractPrerequisitesFromText({
      text: issueBody,
      source: 'issue_body',
      fromCodeReview: false,
    });
    assert.equal(prereqs.length, 1);
    assert.equal(prereqs[0].ref?.repoName, 'matrica-control');
    assert.equal(prereqs[0].ref?.number, 83);
  });

  it('does not treat ordinary PR mentions or related issues in issue/PR text as implementation PRs or closing issues', () => {
    const issueText = `
This issue is similar to https://github.com/matricateam/matrica-control/pull/83 for reference.
Related to https://github.com/matricateam/matrica-gateway/pull/54.
Implemented in https://github.com/matricateam/matrica-infra/pull/91
`;
    const implPrs = extractLinkedPrsFromIssueText({ body: issueText });
    assert.equal(implPrs.length, 1);
    assert.equal(implPrs[0].repoName, 'matrica-infra');
    assert.equal(implPrs[0].number, 91);

    const prClassification = extractLinkedIssuesWithClassificationFromPrText({
      title: 'feat: gateway routing',
      body: `
Closes #55
Depends on matricateam/matrica-control#84
Related to matricateam/matrica-agent#12
See also #99
`,
    });
    assert.deepEqual(
      prClassification.closingRefs.map((r) => r.number),
      [55],
    );
    assert.deepEqual(
      prClassification.relatedRefs.map((r) => r.number),
      [12, 99],
    );
    assert.deepEqual(
      extractLinkedIssuesFromPrText({
        title: 'feat: gateway routing',
        body: 'Closes #55\nDepends on matricateam/matrica-control#84\nRelated to #99',
      }).map((r) => r.number),
      [55],
    );
  });

  it('prevents false reverse dependencies from mixed forward clauses and negations (Bug 3)', () => {
    const text = `
Part of the gateway refactor, depends on matrica-control#84.
Does not block matrica-control#84.
Not blocked by #77.
`;
    const forward = extractPrerequisitesFromText({
      text,
      source: 'issue_body',
      fromCodeReview: false,
    });
    assert.equal(forward.length, 1);
    assert.equal(forward[0].ref?.repoName, 'matrica-control');
    assert.equal(forward[0].ref?.number, 84);

    const reverse = extractReverseDependencyTargetsFromIssueText({ body: text });
    assert.equal(reverse.length, 0);
  });

  it('handles missing, empty, and placeholder inputs gracefully', () => {
    assert.deepEqual(
      extractPrerequisitesFromText({ text: null, source: 'issue_body', fromCodeReview: false }),
      [],
    );
    assert.deepEqual(
      extractPrerequisitesFromText({ text: undefined, source: 'issue_body', fromCodeReview: false }),
      [],
    );
    assert.deepEqual(
      extractPrerequisitesFromText({
        text: '## Prerequisites\n- None\n- N/A\n- ندارد\n- -',
        source: 'issue_body',
        fromCodeReview: false,
      }),
      [],
    );
  });

  it('extracts explicitly repository-qualified Persian natural-language references without treating stopwords as repos', () => {
    const sentence = 'پس از تأیید و ادغام، Dashboard شامل #91 لازم است.';
    const prereqs = extractPrerequisitesFromText({
      text: sentence,
      source: 'issue_comment',
      fromCodeReview: false,
    });

    assert.equal(prereqs.length, 1);
    assert.equal(prereqs[0].ref?.number, 91);
    assert.equal(prereqs[0].ref?.repoName, 'Dashboard');
    assert.equal(prereqs[0].ref?.repoQualifierKind, 'explicit');
    assert.equal(prereqs[0].ref?.kind, 'any');

    // Additional natural-language forms & chained numbers
    const multiRefs = extractGitHubRefs(
      'در ریپو matrica-dashboard (#91) و Dashboard شامل PR #92 و #93',
    );
    assert.deepEqual(
      multiRefs.map((r) => `${r.repoName}:${r.kind}:${r.number}`),
      [
        'matrica-dashboard:any:91',
        'Dashboard:pull_request:92',
        'Dashboard:pull_request:93',
      ],
    );

    // Ordinary English stopwords before #N must NOT be captured as repository names
    const plainRefs = extractGitHubRefs('Depends on #13, closes #55, see #101, PR #83');
    assert.deepEqual(
      plainRefs.map((r) => `${r.repoName || ''}:${r.kind}:${r.number}`).sort(),
      [':any:101', ':any:13', ':any:55', ':pull_request:83'],
    );
  });
});
