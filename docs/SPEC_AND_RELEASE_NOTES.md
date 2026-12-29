# KizunaMap 最新機能仕様・開発結果ドキュメント（機能 1〜7）

- **対象アプリ**: KizunaMap（`https://kizuna-ax.web.app`）
- **対象リポジトリ**: `https://github.com/nagaikiman/kizunamap`
- **基盤環境**: React 19 + TypeScript + Vite + Tailwind CSS + `@xyflow/react` + Firebase（Spark 無料プラン完結）
- **最終更新日**: 2026-12-29

---

## 全体サマリ（機能 1〜7）

コミュニティメンバーからのフィードバックおよび運営視点の要件をもとに、以下の **7つの機能群（1〜6＋グループカレンダー7）** を設計・実装し、自動テストおよびブラウザ実機確認のうえ本番環境へ反映しました。

| # | 機能テーマ | 概要・到達状態 |
| :-: | :--- | :--- |
| **1** | **階層グループ表記 ＆ グループ略称** | 「大グループ名 ＞ 小グループ名」の階層表記に対応。狭い選択枠・人物図向けに入力可能な「グループ略称（`shortName`）」を実装。 |
| **2** | **枠かぶらせ攻撃対策 ＆ レイアウト改善** | グループ枠のリサイズおよびドラッグ移動時に、重なる他グループ・メンバーをリアルタイムに外側へ自動押し出し。カード縦幅拡張に伴う重なりも解消。 |
| **3** | **グループ中心プロフィール ＆ グループオーナー権限** | グループに「全員公開リンク（Connpass等）」と「ログインメンバー限定リンク（Slack/Discord等）」を分離保存。管理者から任命できる「グループオーナー」権限を新設。 |
| **4** | **メンバープロフィール拡充 ＆ イベント企画向け絞り込み** | 「今チャレンジ中！」「関心・やってみたいテーマ」「イベント参加ステータス」を追加し、複数条件で絞り込み可能に。 |
| **5** | **個人間の公開関係線の撤廃 → 自分用メモ矢印連動 ＆ グループ所属線編集** | 他人から見える「人 ↔ 人」の関係線を完全撤廃。「つなぐ」は本人限定の片方向メモ矢印（頭10文字表示・ダブルクリック編集）と完全連動。人物図「グループ所属線: ON」では人 ↔ グループ接続で所属追加・ロール編集が可能に。 |
| **6** | **なりすまし・勝手な役職自称防止 ＆ オーナー保護** | 保護ロール（`adminOnly`）による役職の勝手な付与防止、オーナー人物カード・プロジェクトの他管理者からの保護、一覧からの誤削除防止（編集画面内の警告付き削除）を実装。 |
| **7** | **グループカレンダー（Googleカレンダー統合表示）** | 各グループに公開GoogleカレンダーIDを設定するだけで、全員が見られる「グループカレンダー」タブ／表示モードにグループカラー別で統合表示。 |

---

## 機能別の詳細仕様と開発結果

### 1. 階層グループ表記 ＆ グループ略称（`shortName`）

#### 課題・要件
- 小グループ名だけだと「どの大グループの配下か」が分かりにくい。
- 一方で、所属先選択プルダウンや人物図カード内の狭い枠では「正式な大グループ名 ＞ 正式な小グループ名」だと見切れてしまう。

#### 実装内容
- **階層フォーマッタ**（`src/utils/groupRules.ts`）:
  - `formatGroupHierarchyName(group, allGroups, { preferShortName?: boolean })` を実装。
  - 詳細画面や見出しでは正式名称で `大グループ名 ＞ 小グループ名` を表示。
  - プルダウン・絞り込みパネル・人物図カード・カレンダーのチップなど狭い枠では `preferShortName: true` で `親略称 ＞ 子略称` を優先表示（略称未設定時は正式名称へフォールバック）。
- **グループ編集UI**（`src/components/modals/EntityEditorModals.tsx`）:
  - 「階層種別」の右隣に **「グループ略称（任意・選択枠用・最大16文字）」** 入力欄を追加。
- **永続化**: `Group.shortName` を Firestore（`projects/{projectId}/groups/{groupId}`）および YAML バックアップへ対応。

---

### 2. 枠かぶらせ攻撃対策（自動押し出し）＆ レイアウト重なり解消

#### 課題・要件
- グループ枠を伸ばしたり移動したりすると、他グループを隠したり、所属していない人を枠の中に入っているように見せかけられる問題（枠かぶらせ）があった。
- メンバーカードに「今チャレンジ中！」バッジを追加したことで、縦幅が増えカード同士が重なるケースがあった。

#### 実装内容
- **衝突検出・反復押し出しエンジン**（`src/utils/layoutEngine.ts`）:
  - `resolveRectPushoutCollisions()` を実装。移動・リサイズした枠をアンカーとし、重なるすべての兄弟グループ・直下メンバー・他大グループ・未所属ユーザーを外側へ安全余白付きで押し出す。
- **リアルタイム反映 ＆ 一括保存**（`src/components/canvas/CorrelationCanvas.tsx`）:
  - グループ枠の **リサイズ中（`onResizingGroup`）** および **ドラッグ移動中（`handleNodeDrag`）** の両方で `liveResizeOverrides` によりリアルタイムに周囲を押し出し、操作完了時に影響を受けた全座標をまとめて保存。
  - 小グループを動かして親の大グループ枠が足りなくなった場合、親枠も自動拡張し、さらに隣接する大グループも押し出す多段調整に対応。
- **カード間隔調整**（`src/utils/layoutEngine.ts`, `src/components/canvas/CorrelationCanvas.tsx`）:
  - 初期画面（所属中心）のカード縦ピッチと小グループ幅・枠内クリアランスを拡張し、「今チャレンジ中！」表示時もカードが重ならないレイアウトへ調整。

---

### 3. グループ中心プロフィール（公開範囲別リンク）＆ グループオーナー権限

#### 課題・要件
- グループが単なる箱ではなく、ポータルサイト・Connpass・Slack・Discord 等の入口として機能させたい。
- ただし Slack/Discord 招待リンク等は「ログインメンバー限定」で秘匿し、管理者の負担を減らすため各グループ単位の責任者（グループオーナー）も設定したい。

#### 実装内容
- **2段階公開の外部リンク**（`src/types/domain.ts`, `src/components/modals/EntityEditorModals.tsx`, `src/components/modals/GroupDetailModal.tsx`）:
  - グループごとに最大5件のリンクを登録でき、各リンクに `🌐 全員公開（public）` / `🔒 ログイン限定（members_only）` を設定可能。
  - **Firestore での物理分離**（`src/services/firestoreRepository.ts`, `firestore.rules`）:
    - 全員公開リンクは `projects/{projectId}/groups/{groupId}` に保存。
    - ログイン限定リンクは別コレクション **`projects/{projectId}/groupPrivateDetails/{groupId}`** に分離し、Firestore セキュリティルールで `allow read: if isSignedIn() && canReadProject(projectId);` を強制（未ログイン閲覧者はAPI直接アクセスでも取得不可）。
- **グループオーナー権限**（`Group.ownerUids`, `src/utils/securityGuards.ts`, `firestore.rules`）:
  - プロジェクト管理者がグループ編集画面からログイン済みメンバーを「グループオーナー」に任命・解除可能。
  - グループオーナー（および親大グループのオーナー）は、担当グループの説明・表示色・略称・外部リンク・公開カレンダー・担当グループ内の保護ロールを編集可能（階層変更や削除、他グループの編集は不可）。

---

### 4. メンバープロフィール拡充 ＆ 複数条件絞り込み

#### 課題・要件
- 「仲間のスキル・関心」「今これにチャレンジ中！」が見えると、勉強会やイベントの企画・声かけがしやすくなる。
- 忙しさ（参加可否の温度感）もわかると声をかけやすい。

#### 実装内容
- **新規プロフィール項目**（`src/types/domain.ts`, `src/components/modals/EntityEditorModals.tsx`, `src/components/modals/PersonProfileModal.tsx`, `src/components/canvas/CustomNodes.tsx`）:
  - **今これにチャレンジ中！**（`currentChallenge`・最大140文字）: キャンバス上の人物カードおよびプロフィール詳細にオレンジバッジで表示。
  - **関心・やってみたいテーマ**（`interestTags` / `interestIds`）: プロジェクト単位でタグ管理でき、メンバーに複数紐づけ可能。
  - **イベント参加・声かけステータス**（`availabilityStatus`）: `🟢 声かけ歓迎` / `🟡 興味あり` / `🔴 いま多忙` / 未設定をカード上のドット＆詳細バッジで可視化。
- **絞り込み機能拡張**（`src/components/canvas/CorrelationCanvas.tsx`）:
  - 従来のグループ・ロール・スキル・関係タグに加え、**「関心・やってみたいテーマ」** での複数選択絞り込みに対応。

---

### 5. 個人間の公開関係線の完全撤廃 → 自分用メモ矢印連動 ＆ グループ所属線編集

#### 課題・要件
- 「人と人との公開関係線」は双方向で見解の相違が生じやすく、他人から見られて心地よい表現になりにくい。
- VRChat のメモ機能のように「自分だけが見られる関係性メモ」として残し、キャンバス上の「つなぐ」操作と連動させたい。
- 一方で「どの人がどのグループに所属しているか」はエッジ線で見えると分かりやすく、そのまま所属の編集もしたい。

#### 実装内容
- **人 ↔ 人の公開関係線を完全撤廃**:
  - キャンバス描画・左サイドバー一覧・関係線作成モーダル・アプリ状態層（`upsertRelationship`）・Firestore ルールのすべてで `person ↔ person` の公開関係線を禁止・非表示化（グループ ↔ グループ、グループ ↔ 人物の関係線は引き続き利用可能）。
- **自分専用関係性メモ（`PrivatePersonNote`）と「つなぐ」の完全連動**:
  - 保存先コレクション: **`/userPrivateNotes/{uid}/personNotes/{targetPersonId}`**
  - Firestore ルール: `allow read, write: if isSignedIn() && request.auth.uid == uid;` により、**プロジェクトオーナー・管理者であっても他人のメモは一切閲覧不可**。
  - **キャンバス連動**（`src/components/canvas/CorrelationCanvas.tsx`, `src/components/modals/PersonProfileModal.tsx`）:
    - 「つなぐ」モードで **自分のカード ↔ 相手カード** を結ぶと、相手プロフィール内の「自分だけの関係性メモ」編集が直接開く。
    - メモが保存されている相手へは、**本人ログイン時のみ** 紫色の片方向矢印が表示され、ラベルに **`🔒 ` ＋ メモの頭10文字**（10文字超は `…`）を表示。
    - 矢印の **ダブルクリック** で自分用メモ編集モーダルが開き、矢印選択後の **端点ドラッグ** で四方の結合位置（`sourceHandle` / `targetHandle`）も変更可能。
- **人物図「グループ所属線: ON」での所属追加・編集**:
  - 人物図で「グループ所属線: ON」にすると、メンバー0人のグループも含む全グループを上部へ表示。
  - 「つなぐ」で **人物 ↔ グループ** を結ぶ、または既存の **所属線をダブルクリック** すると、専用の **`MembershipQuickEditorModal`** が開き、その場で所属追加・ロール編集・所属解除が可能（一般ログインユーザーは自分のカードのみ編集可能）。

---

### 6. 保護ロール（役職自称防止）＆ オーナー保護・安全な削除確認

#### 課題・要件
- 一般ユーザーが自分や他人に「リーダー」「PM」等の役職ロールを勝手に付けられないようにしたい。
- 管理者であっても左一覧のゴミ箱ワンクリックで人物が消えるのは危険であり、オーナー自身のカードが他管理者から消されない保護が必要。

#### 実装内容
- **保護ロール（`TagItem.adminOnly`）**（`src/utils/securityGuards.ts`, `src/components/modals/EntityEditorModals.tsx`, `src/components/sidebar/LeftManagementPanel.tsx`）:
  - ロールタグに `adminOnly: true`（鍵アイコン付き）を設定可能。
  - 一般メンバーは保護ロールを付与・解除できず、プロジェクト管理者または該当グループのグループオーナーのみ操作可能。
- **安全な削除確認 ＆ オーナー保護**（`src/components/modals/EntityEditorModals.tsx`, `src/utils/securityGuards.ts`, `firestore.rules`）:
  - 左サイドバーの人物一覧からゴミ箱ボタンを削除し、人物編集画面内の「人物を削除」クリック時に警告確認モーダルを表示。
  - プロジェクトオーナーに紐づく人物カードおよびプロジェクト本体の削除は、他の任命済み管理者からもUI・アプリ層・Firestoreルールの3層で禁止。

---

### 7. グループカレンダー機能（Googleカレンダー公開アドレス統合）

#### 課題・要件
- 「グループカレンダー」タブを追加し、各グループに公開Googleカレンダーのアドレスを設定しておけば、アプリに入ってきた人全員がGoogleカレンダーそのままの操作感でグループ予定を見られるようにしたい。

#### 実装内容
- **GoogleカレンダーID正規化・検証 ＆ 統合URL生成**（`src/utils/googleCalendar.ts`）:
  - 入力形式として以下のいずれにも対応し、安全なカレンダーIDへ自動正規化：
    1. カレンダーID直接入力（例：`xxxx@group.calendar.google.com`）
    2. Googleカレンダー埋め込みURL（`https://calendar.google.com/calendar/embed?src=...`）
    3. 共有URL（`cid=...` の Base64 デコード対応）
    4. Googleカレンダーの `<iframe>` 埋め込みコードそのまま貼り付け
  - `calendar.google.com` 以外のドメインや不正文字・スクリプト混入はバリデーションで拒否。
  - 複数グループの公開カレンダーIDと各グループのテーマカラー（`group.color`）を1つの公式埋め込みURLへ統合（タイムゾーン `Asia/Tokyo`、日本語 `hl=ja`、月/週/予定リスト切替対応）。
- **グループカレンダーUI**（`src/components/canvas/GroupCalendarView.tsx`, `src/components/canvas/CorrelationCanvas.tsx`）:
  - 上部タブおよび表示モード切替バーに **`グループカレンダー`**（`viewMode: 'calendar'`）を追加。**未ログイン閲覧者を含む全員がワンクリックで閲覧可能**。
  - 上部のグループ別カラーチップで、表示するグループカレンダーを自在にON/OFF切替可能。
  - 月 / 週 / 予定リストの切替、別タブ拡大表示、各グループの「自分のGoogleカレンダーへ登録 ↗」リンク、管理者・グループオーナー向けの「カレンダー設定」ショートカットを装備。
- **グループ編集・詳細画面連携**（`src/components/modals/EntityEditorModals.tsx`, `src/components/modals/GroupDetailModal.tsx`）:
  - グループ編集画面に「グループの公開Googleカレンダー設定（任意）」入力欄とリアルタイム認識プレビューを追加。
  - グループ詳細モーダルにも公開カレンダー連携バナーと登録リンクを表示。
- **コスト・運用前提**:
  - Google Calendar APIキー不要・Firebase Spark 無料プランのまま運用可能。
  - 対象カレンダーは Googleカレンダー側の設定で **「一般公開して誰でも利用できるようにする」** をONにする必要がある。

---

## Firestore コレクション構成 ＆ セキュリティ境界（最新）

| コレクションパス | 格納データ | 読み取り権限 | 書き込み権限 |
| :--- | :--- | :--- | :--- |
| `/projects/{projectId}` | プロジェクト基本情報・各種タグ（`interestTags` 含む）・`adminUids` | 公開時は全員 / 非公開時は管理者 | 作成: 運営 / 更新: 管理者 / 削除: オーナー・運営 |
| `/projects/{projectId}/groups/{groupId}` | グループ階層・`shortName`・全員公開リンク・`ownerUids`・`googleCalendarId` | プロジェクト閲覧者 | 作成・削除: 管理者 / 更新: 管理者またはグループオーナー |
| `/projects/{projectId}/groupPrivateDetails/{groupId}` | **ログイン限定リンク**（Slack / Discord 招待等） | **ログイン済み閲覧者のみ** | 管理者またはグループオーナー |
| `/projects/{projectId}/people/{personId}` | 人物カード・ロール・スキル・関心・`currentChallenge`・`availabilityStatus` | プロジェクト閲覧者 | 管理者または本人（オーナーカード削除不可） |
| `/projects/{projectId}/memberships/{membershipId}` | グループ所属・グループ内ロール | プロジェクト閲覧者 | 管理者または本人 |
| `/projects/{projectId}/relationships/{relationshipId}` | グループ間／グループ↔人物の関係線（※人↔人はルールで禁止） | プロジェクト閲覧者 | 管理者または関係する本人 |
| `/projects/{projectId}/diagrams/{diagramId}` | 相関図タブ（`mixed` / `people` / `groups` / `calendar`）・座標・絞り込み | プロジェクト閲覧者 | 管理者（閲覧者はローカル表示切替のみ） |
| `/userProfiles/{uid}` | 本人プロフィール・`currentChallenge`・`availabilityStatus` | 公開時は全員 / 非公開時は本人のみ | **所有者本人のみ** |
| `/profileIcons/{uid}` | 本人アイコン（128×128 WebP） | 公開時は全員 / 非公開時は本人のみ | **所有者本人のみ** |
| `/userPrivateNotes/{uid}/personNotes/{targetPersonId}` | **自分だけの関係性メモ** ＆ 矢印ハンドル位置 | **所有者本人のみ（管理者も不可）** | **所有者本人のみ** |
| `/invitations/{invitationId}` | Googleアカウントひも付け招待 | 管理者または招待対象本人 | 作成・削除: 管理者 / 承認・辞退: 対象本人 |

---

## 自動テスト・ビルド検証結果

- **TypeScript / Vite プロダクションビルド**: `npm run build` 成功（型エラー 0件）
- **単体・UI結合テスト（Vitest）**: `tests/domainAndSecurity.test.tsx` **13 / 13 件 すべて PASS**
  - テスト 1〜11: 公開/非公開アクセス制御、本人プロフィール所有権、招待承認、複数所属重複除外集計、画像・URL・文字数検証、YAMLバックアップ、リストからの管理者任命・解除、オーナー保護
  - テスト 12: 階層グループ表記＆略称表示、人↔人公開関係線の撤廃、枠リサイズ衝突押し出し、グループオーナー権限、ログイン限定リンク制御、保護ロール（`adminOnly`）検証
  - テスト 13: GoogleカレンダーID/URL/iframe正規化、不正ドメイン拒否、複数グループ統合埋め込みURL生成、グループカレンダー画面表示UI結合テスト
