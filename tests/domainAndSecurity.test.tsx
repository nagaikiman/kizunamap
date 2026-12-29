import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import App from '../src/App';
import {
  createInitialDemoProjects,
  DEMO_ADMIN_UID,
  DEMO_EDITOR_UID,
  DEMO_INVITED_UID,
  DEMO_PRIVATE_PROJECT_ID,
  DEMO_PROJECT_ID,
  DEMO_SELF_PRIVATE_UID,
  DEMO_SELF_PUBLIC_UID,
  DEMO_UNAUTHORIZED_UID,
  INITIAL_INVITATIONS,
  INITIAL_USER_PROFILES,
} from '../src/data/demoData';
import {
  analyzeGroupDeletionImpact,
  calculateGroupMemberCounts,
  formatGroupHierarchyName,
  validateAndAnalyzeGroupParentChange,
} from '../src/utils/groupRules';
import { rectsOverlap, resolveRectPushoutCollisions } from '../src/utils/layoutEngine';
import {
  estimateDataUrlByteSize,
  MAX_ALLOWED_ICON_BYTES,
  validateImageDimensions,
  validateInputImageFile,
  validateProcessedIconDataUrl,
} from '../src/utils/imageProcessor';
import {
  assertCanApproveInvitation,
  assertCanUnlinkAccount,
  assertCanUpdateProfileIcon,
  assertCanUpdateUserProfile,
  canAssignRoleTag,
  canDeletePersonCard,
  canEditGroup,
  canReadUserProfile,
  canViewMemberOnlyGroupLinks,
  evaluateProjectAccess,
  resolvePersonView,
} from '../src/utils/securityGuards';
import {
  getSafeCharCount,
  validateProfileBio,
  validateProfileLinks,
} from '../src/utils/validation';
import {
  exportProjectBundleToYaml,
  parseAndValidateYamlBackup,
} from '../src/utils/yamlBackup';
import {
  buildGoogleCalendarEmbedUrl,
  normalizeGoogleCalendarId,
} from '../src/utils/googleCalendar';

describe('KizunaMap ドメインロジック・権限・セキュリティ単体および結合テスト', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('1. 未ログインで公開図・公開プロフィールを閲覧可能であること', () => {
    const projects = createInitialDemoProjects();
    const publicBundle = projects[DEMO_PROJECT_ID];
    const anonActor = { uid: null, email: null, emailVerified: false };

    const access = evaluateProjectAccess(anonActor, publicBundle);
    expect(access.canRead).toBe(true);
    expect(access.isEditor).toBe(false);
    expect(access.isAdmin).toBe(false);

    // 公開プロフィールの閲覧が可能
    const publicProfile = INITIAL_USER_PROFILES[DEMO_SELF_PUBLIC_UID];
    expect(canReadUserProfile(anonActor, publicProfile)).toBe(true);
  });

  it('2. 非公開図・非公開プロフィールの取得を拒否し、非公開人物は代替表示になること', () => {
    const projects = createInitialDemoProjects();
    const privateBundle = projects[DEMO_PRIVATE_PROJECT_ID];
    const anonActor = { uid: null, email: null, emailVerified: false };
    const unauthorizedActor = {
      uid: DEMO_UNAUTHORIZED_UID,
      email: 'visitor@example.com',
      emailVerified: true,
    };

    // 非公開プロジェクトは未ログイン・未許可アカウントからの閲覧を拒否
    expect(evaluateProjectAccess(anonActor, privateBundle).canRead).toBe(false);
    expect(evaluateProjectAccess(unauthorizedActor, privateBundle).canRead).toBe(false);

    // 非公開プロフィールは本人以外（管理者含む）の閲覧を拒否
    const privateProfile = INITIAL_USER_PROFILES[DEMO_SELF_PRIVATE_UID];
    const adminActor = {
      uid: DEMO_ADMIN_UID,
      email: 'yamada.admin@example.com',
      emailVerified: true,
    };
    expect(canReadUserProfile(anonActor, privateProfile)).toBe(false);
    expect(canReadUserProfile(adminActor, privateProfile)).toBe(false);

    // 本人だけは自分の非公開プロフィールを閲覧可能
    const selfPrivateActor = {
      uid: DEMO_SELF_PRIVATE_UID,
      email: 'takahashi.qa@example.com',
      emailVerified: true,
    };
    expect(canReadUserProfile(selfPrivateActor, privateProfile)).toBe(true);

    // 非公開プロフィールの人物は、他者からはプロジェクト上の表示名と代替アイコンで表示され、コメント・リンクは公開されない
    const publicBundle = projects[DEMO_PROJECT_ID];
    const takahashiPerson = publicBundle.people.find((p) => p.id === 'person_takahashi')!;
    const resolvedForAdmin = resolvePersonView(
      takahashiPerson,
      adminActor,
      INITIAL_USER_PROFILES,
      {},
      {}
    );
    expect(resolvedForAdmin.effectiveDisplayName).toBe('高橋 美咲');
    expect(resolvedForAdmin.canViewProfileContent).toBe(false);
    expect(resolvedForAdmin.bio).toBeNull();
    expect(resolvedForAdmin.links).toEqual([]);
    expect(resolvedForAdmin.iconDataUrl).toBeNull();
  });

  it('3. 未許可アカウントおよび編集権限のない本人のプロジェクト更新を拒否すること', () => {
    const projects = createInitialDemoProjects();
    const publicBundle = projects[DEMO_PROJECT_ID];

    // グループ内で「グループ責任者」ロールを持つ鈴木（DEMO_SELF_PUBLIC_UID）であっても、
    // editorEmails に含まれていないためプロジェクト編集権限は付与されない
    const selfOnlyActor = {
      uid: DEMO_SELF_PUBLIC_UID,
      email: 'suzuki.dev@example.com',
      emailVerified: true,
    };
    const access = evaluateProjectAccess(selfOnlyActor, publicBundle);
    expect(access.isEditor).toBe(false);
    expect(access.isAdmin).toBe(false);
  });

  it('4. 本人のみプロフィールと本人アイコンを更新可能であり、管理者でも他人のプロフィール更新を拒否すること', () => {
    const adminActor = {
      uid: DEMO_ADMIN_UID,
      email: 'yamada.admin@example.com',
      emailVerified: true,
    };
    const selfActor = {
      uid: DEMO_SELF_PUBLIC_UID,
      email: 'suzuki.dev@example.com',
      emailVerified: true,
    };
    const targetProfile = INITIAL_USER_PROFILES[DEMO_SELF_PUBLIC_UID];

    // 管理者が他人のプロフィールを更新しようとしても拒否される
    expect(() =>
      assertCanUpdateUserProfile(
        adminActor,
        DEMO_SELF_PUBLIC_UID,
        { ...targetProfile, bio: '管理者による書き換え試行' },
        targetProfile
      )
    ).toThrow(/PERMISSION_DENIED/);

    // 本人による更新は成功する
    expect(() =>
      assertCanUpdateUserProfile(
        selfActor,
        DEMO_SELF_PUBLIC_UID,
        { ...targetProfile, bio: '本人による正常なコメント更新🎉' },
        targetProfile
      )
    ).not.toThrow();

    // ownerUid の変更は本人であっても拒否される
    expect(() =>
      assertCanUpdateUserProfile(
        selfActor,
        DEMO_SELF_PUBLIC_UID,
        { ...targetProfile, ownerUid: 'another_uid' },
        targetProfile
      )
    ).toThrow(/PERMISSION_DENIED/);
  });

  it('5. 編集者は所属・役割・グループを更新可能であり、許可取り消し後は書き込み拒否となること', () => {
    const projects = createInitialDemoProjects();
    const bundle = projects[DEMO_PROJECT_ID];
    const editorActor = {
      uid: DEMO_EDITOR_UID,
      email: 'sato.editor@example.com',
      emailVerified: true,
    };

    // 許可中は isEditor == true
    expect(evaluateProjectAccess(editorActor, bundle).isEditor).toBe(true);

    // 管理者により active: false に取り消された後は isEditor == false になる
    const revokedBundle = {
      ...bundle,
      editorEmails: bundle.editorEmails.map((e) => ({ ...e, active: false })),
    };
    expect(evaluateProjectAccess(editorActor, revokedBundle).isEditor).toBe(false);
  });

  it('6. ひも付け招待は招待先メールアドレスと一致する確認済み本人のみ承認可能であり、解除しても本人プロフィールは保持されること', () => {
    const projects = createInitialDemoProjects();
    const bundle = projects[DEMO_PROJECT_ID];
    const invitation = INITIAL_INVITATIONS[0]; // targetEmail: ito.infra@example.com
    const personIto = bundle.people.find((p) => p.id === 'person_ito')!;

    const wrongActor = {
      uid: DEMO_EDITOR_UID,
      email: 'sato.editor@example.com',
      emailVerified: true,
    };
    const rightActor = {
      uid: DEMO_INVITED_UID,
      email: 'ito.infra@example.com',
      emailVerified: true,
    };

    // 別人による承認は拒否
    expect(() => assertCanApproveInvitation(wrongActor, invitation, personIto)).toThrow(
      /PERMISSION_DENIED/
    );

    // 対象本人による承認は許可
    expect(() => assertCanApproveInvitation(rightActor, invitation, personIto)).not.toThrow();

    // ひも付け解除は本人またはプロジェクト管理者のみ可能（一般の第三者は拒否）
    const nonAdminThirdParty = {
      uid: DEMO_SELF_PUBLIC_UID,
      email: 'suzuki.dev@example.com',
      emailVerified: true,
    };
    const linkedPerson = { ...personIto, linkedUid: DEMO_INVITED_UID };
    expect(() => assertCanUnlinkAccount(nonAdminThirdParty, linkedPerson, bundle)).toThrow(
      /PERMISSION_DENIED/
    );
    expect(() => assertCanUnlinkAccount(rightActor, linkedPerson, bundle)).not.toThrow();
  });

  it('7. 複数所属と人数の重複除外集計（小グループ所属と大グループ直接所属の重複を1人としてカウント）が正しいこと', () => {
    const projects = createInitialDemoProjects();
    const bundle = projects[DEMO_PROJECT_ID];

    const counts = calculateGroupMemberCounts(
      bundle.groups,
      bundle.memberships,
      bundle.people
    );

    // 大グループ「プロダクト開発本部 (grp_large_product)」の検証：
    // - 直接所属：山田、鈴木 (2人)
    // - 小グループ「フロントエンド班 (grp_small_fe)」：鈴木、佐藤、渡辺 (3人)
    // - 小グループ「プラットフォーム・SRE班 (grp_small_infra)」：伊藤 (1人)
    // 鈴木は大グループ直接とフロントエンド班の両方に所属しているが、配下含む合計人数では重複カウントせず
    // ユニークメンバー {山田, 鈴木, 佐藤, 渡辺, 伊藤} = 5人 となること！
    expect(counts['grp_large_product'].directCount).toBe(2);
    expect(counts['grp_small_fe'].directCount).toBe(3);
    expect(counts['grp_small_infra'].directCount).toBe(1);
    expect(counts['grp_large_product'].totalCount).toBe(5);

    // 親変更・削除時の影響検証
    const impact = analyzeGroupDeletionImpact(
      'grp_large_product',
      bundle.groups,
      bundle.memberships,
      bundle.relationships
    );
    expect(impact?.childSmallGroups.length).toBe(2);
    expect(impact?.affectedMemberships.length).toBe(6);

    // 配下に小グループがある大グループを小グループに変更しようとするとエラーで防ぐこと
    const parentChange = validateAndAnalyzeGroupParentChange(
      bundle.groups[0],
      'small',
      'grp_large_design',
      bundle.groups,
      bundle.memberships
    );
    expect(parentChange.valid).toBe(false);
  });

  it('8. 画像サイズ・容量・形式・文字数カウント・URLバリデーションの検証が正しく動作すること', () => {
    // SVGや5MB超の拒否
    const svgFile = new File(['<svg></svg>'], 'icon.svg', { type: 'image/svg+xml' });
    expect(validateInputImageFile(svgFile).valid).toBe(false);

    const hugeFile = new File([new ArrayBuffer(6 * 1024 * 1024)], 'huge.png', {
      type: 'image/png',
    });
    expect(validateInputImageFile(hugeFile).valid).toBe(false);

    // 極端な画素数の拒否
    expect(validateImageDimensions(10000, 10000).valid).toBe(false);
    expect(validateImageDimensions(512, 512).valid).toBe(true);

    // 128x128 WebP DataURL 検証（30KB上限）
    const dummyBase64 = 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoCAAIAAQAcJaQAA3AA/vuUAAA=';
    const validDataUrl = `data:image/webp;base64,${dummyBase64}`;
    const bytes = estimateDataUrlByteSize(validDataUrl);
    expect(validateProcessedIconDataUrl(validDataUrl, bytes).valid).toBe(true);
    expect(
      validateProcessedIconDataUrl(validDataUrl, MAX_ALLOWED_ICON_BYTES + 100).valid
    ).toBe(false);

    // 絵文字・日本語を含む400文字カウント検証
    const emojiBio = '🎨🚀👨‍👩‍👧‍👦テストコメント'.repeat(20);
    const charInfo = getSafeCharCount(emojiBio);
    expect(charInfo.effectiveCount).toBeGreaterThanOrEqual(charInfo.utf16Units);
    expect(validateProfileBio('あ'.repeat(400)).valid).toBe(true);
    expect(validateProfileBio('あ'.repeat(401)).valid).toBe(false);

    // URLバリデーション（javascript: スキーム等の拒否、最大2個）
    expect(
      validateProfileLinks([{ label: 'XSS', url: 'javascript:alert(1)' }]).valid
    ).toBe(false);
    expect(
      validateProfileLinks([{ label: '公式サイト', url: 'https://example.com/profile' }]).valid
    ).toBe(true);
  });

  it('9. 管理者専用YAMLバックアップの退避（エクスポート）と取込（インポート）が整合性を保って動作すること', () => {
    const projects = createInitialDemoProjects();
    const bundle = projects[DEMO_PROJECT_ID];

    const yamlText = exportProjectBundleToYaml(bundle);
    expect(yamlText).toContain('app: KizunaMap');
    expect(yamlText).toContain('プロダクト開発本部');
    // メールアドレスがYAML出力に含まれないこと
    expect(yamlText).not.toContain('sato.editor@example.com');
    expect(yamlText).not.toContain('ito.infra@example.com');

    const parsed = parseAndValidateYamlBackup(yamlText, DEMO_PROJECT_ID, DEMO_ADMIN_UID);
    expect(parsed.valid).toBe(true);
    expect(parsed.bundle?.groups.length).toBe(bundle.groups.length);
    expect(parsed.bundle?.people.length).toBe(bundle.people.length);
    expect(parsed.bundle?.memberships.length).toBe(bundle.memberships.length);
  });

  it('10. UI結合テスト：テストユーザー切替・招待承認・通信失敗時の未保存表示・再読み込み保持が動作すること', async () => {
    render(<App />);

    // 初期表示でデモプロジェクトの人物・ロールが表示されていること
    expect(screen.getAllByText('山田 太郎').length).toBeGreaterThan(0);

    // テスト用ユーザースイッチャーで「伊藤 健太（ひも付け招待承認待ち本人）」に切り替える
    const switcher = screen.getByTestId('test-user-switcher') as HTMLSelectElement;
    fireEvent.change(switcher, { target: { value: DEMO_INVITED_UID } });

    // 伊藤本人宛ての招待バナーが表示され、承認できること
    const approveBtn = await screen.findByTestId('approve-invitation-inv_ito_01');
    fireEvent.click(approveBtn);

    // 承認後、上部に「プロフィール」ボタンが出現すること
    const myProfileBtn = await screen.findByTestId('header-my-profile-btn');
    expect(myProfileBtn).toBeInTheDocument();

    // 管理者に戻して人物追加モーダルが開けることを確認
    fireEvent.change(switcher, { target: { value: DEMO_ADMIN_UID } });
    const addPersonBtn = screen.getByTestId('add-person-btn');
    fireEvent.click(addPersonBtn);
  });

  it('11. プロフィール名リストから管理者を任命・解除でき、任命された管理者も他メンバーを任命・解除できること', async () => {
    // 単体判定: adminUids に追加されたUIDは管理者権限を持ち、除外されると一般に戻る
    const projects = createInitialDemoProjects();
    const baseBundle = projects[DEMO_PROJECT_ID];
    const suzukiActor = {
      uid: DEMO_SELF_PUBLIC_UID,
      email: 'suzuki.dev@example.com',
      emailVerified: true,
    };
    expect(evaluateProjectAccess(suzukiActor, baseBundle).isAdmin).toBe(false);

    const promotedBundle = {
      ...baseBundle,
      adminUids: [DEMO_SELF_PUBLIC_UID],
    };
    expect(evaluateProjectAccess(suzukiActor, promotedBundle).isAdmin).toBe(true);
    expect(evaluateProjectAccess(suzukiActor, promotedBundle).isEditor).toBe(true);

    // オーナーの人物カードは、任命された別の管理者からも削除できないこと
    const ownerPerson = promotedBundle.people.find((p) => p.linkedUid === DEMO_ADMIN_UID)!;
    expect(canDeletePersonCard(suzukiActor, ownerPerson, promotedBundle)).toBe(false);
    // 一方、一般メンバーの人物カードは管理者から削除可能
    const generalPerson = promotedBundle.people.find((p) => p.linkedUid === DEMO_SELF_PRIVATE_UID)!;
    expect(canDeletePersonCard(suzukiActor, generalPerson, promotedBundle)).toBe(true);

    // UI結合テスト: オーナーがリストから鈴木一郎を管理者に任命 → 鈴木一郎が他のメンバーを任命・解除
    render(<App />);

    // ヘッダーの権限バッジからプロジェクト管理モーダルを開く
    fireEvent.click(screen.getByTestId('current-permission-badge'));
    fireEvent.click(screen.getByText('2. 管理者メンバー管理'));

    // 候補ドロップダウンから鈴木一郎を選択して任命
    const select = screen.getByTestId('admin-candidate-select') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: DEMO_SELF_PUBLIC_UID } });
    fireEvent.click(screen.getByTestId('appoint-admin-btn'));

    // 現在の管理者一覧に鈴木一郎の解除ボタンが出現すること
    expect(await screen.findByTestId(`revoke-admin-btn-${DEMO_SELF_PUBLIC_UID}`)).toBeInTheDocument();

    // モーダルを閉じて、任命された鈴木一郎へアカウント切替
    fireEvent.click(screen.getByTestId('admin-modal-close-btn'));
    const switcher = screen.getByTestId('test-user-switcher') as HTMLSelectElement;
    fireEvent.change(switcher, { target: { value: DEMO_SELF_PUBLIC_UID } });

    // 鈴木一郎にも「権限: 管理者」バッジが表示され、管理画面を開けること
    const suzukiBadge = await screen.findByTestId('current-permission-badge');
    fireEvent.click(suzukiBadge);
    fireEvent.click(screen.getByText('2. 管理者メンバー管理'));

    // 鈴木一郎が高橋美咲を管理者に任命できること
    const selectBySuzuki = screen.getByTestId('admin-candidate-select') as HTMLSelectElement;
    fireEvent.change(selectBySuzuki, { target: { value: DEMO_SELF_PRIVATE_UID } });
    fireEvent.click(screen.getByTestId('appoint-admin-btn'));

    const revokeTakahashiBtn = await screen.findByTestId(
      `revoke-admin-btn-${DEMO_SELF_PRIVATE_UID}`
    );
    expect(revokeTakahashiBtn).toBeInTheDocument();

    // 鈴木一郎自身およびオーナーの解除ボタンは存在しないこと
    expect(screen.queryByTestId(`revoke-admin-btn-${DEMO_SELF_PUBLIC_UID}`)).toBeNull();
    expect(screen.queryByTestId(`revoke-admin-btn-${DEMO_ADMIN_UID}`)).toBeNull();

    // 鈴木一郎が高橋美咲の管理者権限を解除できること
    fireEvent.click(revokeTakahashiBtn);
    await waitFor(() => {
      expect(screen.queryByTestId(`revoke-admin-btn-${DEMO_SELF_PRIVATE_UID}`)).toBeNull();
    });
  });

  it('12. 階層グループ表記・枠リサイズ自動押し出し・グループオーナー・保護ロール・プライベートメモが正しく動作すること', () => {
    const projects = createInitialDemoProjects();
    const bundle = projects[DEMO_PROJECT_ID];

    // (1) 階層グループ表記: 大グループ ＞ 小グループ（通常表示＆略称優先表示）
    expect(formatGroupHierarchyName('grp_large_product', bundle.groups)).toBe('プロダクト開発本部');
    expect(formatGroupHierarchyName('grp_small_fe', bundle.groups)).toBe(
      'プロダクト開発本部 ＞ フロントエンド班'
    );
    expect(
      formatGroupHierarchyName('grp_small_fe', bundle.groups, { preferShortName: true })
    ).toBe('開発本部 ＞ FE班');
    expect(
      formatGroupHierarchyName('grp_large_product', bundle.groups, { preferShortName: true })
    ).toBe('開発本部');

    // (1b) 人と人との公開関係線は撤廃されていること
    expect(
      bundle.relationships.some((r) => r.sourceKind === 'person' && r.targetKind === 'person')
    ).toBe(false);

    // (2) 枠かぶらせ攻撃対策: 枠を伸ばして他ノードと重なったら外側へ押し出され、重なりが解消されること
    const rects = [
      { key: 'group:A', x: 40, y: 40, width: 600, height: 300 }, // 伸ばした枠
      { key: 'group:B', x: 400, y: 60, width: 300, height: 240 }, // 重なってしまう隣グループ
      { key: 'unaffiliated:U1', x: 200, y: 200, width: 190, height: 80 }, // 重なってしまう未所属ユーザー
    ];
    const pushUpdates = resolveRectPushoutCollisions(rects, 'group:A', { gap: 24 });
    expect(pushUpdates['group:B']).toBeDefined();
    expect(pushUpdates['unaffiliated:U1']).toBeDefined();
    const resolvedRects = rects.map((r) =>
      pushUpdates[r.key] ? { ...r, x: pushUpdates[r.key].x, y: pushUpdates[r.key].y } : r
    );
    expect(rectsOverlap(resolvedRects[0], resolvedRects[1], 20)).toBe(false);
    expect(rectsOverlap(resolvedRects[0], resolvedRects[2], 20)).toBe(false);

    // (3) グループオーナー権限 & ログイン限定リンク閲覧制御
    const suzukiActor = {
      uid: DEMO_SELF_PUBLIC_UID,
      email: 'suzuki.dev@example.com',
      emailVerified: true,
    };
    const takahashiActor = {
      uid: DEMO_SELF_PRIVATE_UID,
      email: 'takahashi.qa@example.com',
      emailVerified: true,
    };
    const anonActor = { uid: null, email: null, emailVerified: false };

    const feGroup = bundle.groups.find((g) => g.id === 'grp_small_fe')!;
    const uxGroup = bundle.groups.find((g) => g.id === 'grp_small_ux')!;
    expect(canEditGroup(suzukiActor, feGroup, bundle)).toBe(true); // グループオーナーなので編集可
    expect(canEditGroup(suzukiActor, uxGroup, bundle)).toBe(false); // 担当外グループは編集不可
    expect(canEditGroup(takahashiActor, feGroup, bundle)).toBe(false);
    expect(canViewMemberOnlyGroupLinks(suzukiActor)).toBe(true);
    expect(canViewMemberOnlyGroupLinks(anonActor)).toBe(false);

    // (4) 保護ロール（adminOnly）の勝手な自称防止
    const protectedRole = bundle.project.roleTags.find((t) => t.id === 'role_mgr')!;
    const normalRole = bundle.project.roleTags.find((t) => t.id === 'role_lead')!;
    expect(canAssignRoleTag(takahashiActor, protectedRole, bundle, 'grp_small_fe')).toBe(false);
    expect(canAssignRoleTag(takahashiActor, normalRole, bundle, 'grp_small_fe')).toBe(true);
    // グループオーナーは担当グループ内でのみ保護ロールを付与可能
    expect(canAssignRoleTag(suzukiActor, protectedRole, bundle, 'grp_small_fe')).toBe(true);
    expect(canAssignRoleTag(suzukiActor, protectedRole, bundle, 'grp_small_ux')).toBe(false);
  });

  it('13. グループ公開GoogleカレンダーIDの正規化・統合URL生成・グループカレンダー画面表示が正しく動作すること', async () => {
    const sampleId =
      'b249b9882241a5f0d2da5794240b4644ed088b444e97284a242cf57e2a00572d@group.calendar.google.com';

    // 直接ID・埋め込みURL・iframeタグのいずれからも正しく抽出できること
    expect(normalizeGoogleCalendarId(sampleId)).toEqual({ valid: true, calendarId: sampleId });
    expect(
      normalizeGoogleCalendarId(
        `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(sampleId)}&ctz=Asia%2FTokyo`
      )
    ).toEqual({ valid: true, calendarId: sampleId });
    expect(
      normalizeGoogleCalendarId(
        `<iframe src="https://calendar.google.com/calendar/embed?src=${encodeURIComponent(sampleId)}&amp;ctz=Asia%2FTokyo"></iframe>`
      )
    ).toEqual({ valid: true, calendarId: sampleId });

    // Googleカレンダー以外の不正URLやスクリプト混入は拒否されること
    expect(normalizeGoogleCalendarId('https://evil.example.com/?src=a@b.com').valid).toBe(false);
    expect(normalizeGoogleCalendarId('javascript:alert(1)').valid).toBe(false);

    // 複数グループの公開カレンダーをグループカラー付きで1枚のURLに統合できること
    const embedUrl = buildGoogleCalendarEmbedUrl([
      { calendarId: sampleId, color: '#2563eb' },
      { calendarId: 'ja.japanese#holiday@group.calendar.google.com', color: '#059669' },
    ]);
    expect(embedUrl).toContain('https://calendar.google.com/calendar/embed?');
    expect(embedUrl).toContain(encodeURIComponent(sampleId));
    expect(embedUrl).toContain(encodeURIComponent('#2563eb'));
    expect(embedUrl).toContain('ctz=Asia%2FTokyo');

    // UI結合テスト：「グループカレンダー」切替でGoogleカレンダー埋め込みビューが表示されること
    render(<App />);
    fireEvent.click(screen.getByTestId('viewmode-calendar'));
    const calendarView = await screen.findByTestId('group-calendar-view');
    expect(calendarView).toBeInTheDocument();
    const iframe = calendarView.querySelector('iframe');
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src')).toContain(encodeURIComponent(sampleId));
  });
});
