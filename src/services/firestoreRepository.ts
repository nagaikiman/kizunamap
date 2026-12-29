import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  writeBatch,
  type Firestore,
  type WriteBatch,
} from 'firebase/firestore';
import type {
  AccountInvitation,
  Diagram,
  EditorEmailRecord,
  Group,
  Membership,
  Person,
  PrivatePersonNote,
  ProfileIconDoc,
  Project,
  ProjectBundle,
  ProjectIconDoc,
  Relationship,
  UserProfile,
} from '../types/domain';
import { canEditGroup, evaluateProjectAccess, type AuthActor } from '../utils/securityGuards';

export interface FirestoreWorkspaceSnapshot {
  projects: Record<string, ProjectBundle>;
  userProfiles: Record<string, UserProfile>;
  profileIcons: Record<string, ProfileIconDoc>;
  invitations: AccountInvitation[];
  privateNotesByUid?: Record<string, Record<string, PrivatePersonNote>>;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ============================================================================
// Firestore ルールの hasOnly 制約に厳密一致させるシリアライザ群
// ============================================================================

export function serializeProjectDoc(bundle: ProjectBundle): Record<string, unknown> {
  const p = bundle.project;
  const adminUids = Array.isArray(bundle.adminUids)
    ? bundle.adminUids
    : Array.isArray(p.adminUids)
      ? p.adminUids
      : [];
  return {
    id: p.id,
    name: p.name,
    description: p.description ?? '',
    ownerUid: p.ownerUid,
    isPublic: Boolean(p.isPublic),
    roleTags: p.roleTags ?? [],
    skillTags: p.skillTags ?? [],
    interestTags: p.interestTags ?? [],
    relationTags: p.relationTags ?? [],
    groupTags: p.groupTags ?? [],
    adminUids,
    allowPublicPersonRelations: p.allowPublicPersonRelations !== false,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export function serializeGroupDoc(g: Group): Record<string, unknown> {
  return {
    id: g.id,
    projectId: g.projectId,
    name: g.name,
    shortName: g.shortName ?? '',
    kind: g.kind,
    parentGroupId: g.parentGroupId ?? null,
    color: g.color,
    description: g.description ?? '',
    tags: g.tags ?? [],
    links: (g.links ?? []).filter((l) => l.visibility === 'public'),
    ownerUids: g.ownerUids ?? [],
    googleCalendarId: g.googleCalendarId ?? '',
    iconId: g.iconId ?? null,
    iconRevision: g.iconRevision ?? 0,
    avatarPreset: g.avatarPreset ?? 'building',
    order: g.order ?? 0,
    updatedAt: g.updatedAt,
  };
}

export function serializeGroupPrivateDetailsDoc(g: Group): Record<string, unknown> {
  return {
    groupId: g.id,
    projectId: g.projectId,
    memberLinks: (g.memberLinks ?? []).filter((l) => l.visibility === 'members_only'),
    updatedAt: g.updatedAt,
  };
}

export function serializePersonDoc(p: Person): Record<string, unknown> {
  return {
    id: p.id,
    projectId: p.projectId,
    displayName: p.displayName,
    globalRoleIds: p.globalRoleIds ?? [],
    skillIds: p.skillIds ?? [],
    interestIds: p.interestIds ?? [],
    currentChallenge: p.currentChallenge ?? '',
    availabilityStatus: p.availabilityStatus ?? 'unset',
    color: p.color,
    projectMemo: p.projectMemo ?? '',
    linkedUid: p.linkedUid ?? null,
    activeInvitationId: p.activeInvitationId ?? null,
    tempIconId: p.tempIconId ?? null,
    tempIconRevision: p.tempIconRevision ?? 0,
    avatarPreset: p.avatarPreset ?? 'user',
    updatedAt: p.updatedAt,
  };
}

export function serializeMembershipDoc(m: Membership): Record<string, unknown> {
  return {
    id: m.id,
    projectId: m.projectId,
    personId: m.personId,
    groupId: m.groupId,
    roleIds: m.roleIds ?? [],
    memo: m.memo ?? '',
    updatedAt: m.updatedAt,
  };
}

export function serializeRelationshipDoc(r: Relationship): Record<string, unknown> {
  return {
    id: r.id,
    projectId: r.projectId,
    sourceKind: r.sourceKind,
    sourceId: r.sourceId,
    targetKind: r.targetKind,
    targetId: r.targetId,
    sourceHandle: r.sourceHandle ?? null,
    targetHandle: r.targetHandle ?? null,
    label: r.label,
    tagIds: r.tagIds ?? [],
    direction: r.direction,
    color: r.color,
    lineStyle: r.lineStyle,
    memo: r.memo ?? '',
    updatedAt: r.updatedAt,
  };
}

export function serializeDiagramDoc(d: Diagram): Record<string, unknown> {
  return {
    id: d.id,
    projectId: d.projectId,
    name: d.name,
    description: d.description ?? '',
    viewMode: d.viewMode,
    nodeStyle: d.nodeStyle,
    nodePositions: d.nodePositions ?? {},
    collapsedGroupIds: d.collapsedGroupIds ?? [],
    hiddenNodeIds: d.hiddenNodeIds ?? [],
    filterConfig: d.filterConfig,
    order: d.order ?? 0,
    updatedAt: d.updatedAt,
  };
}

export function serializeProjectIconDoc(ic: ProjectIconDoc): Record<string, unknown> {
  return {
    id: ic.id,
    projectId: ic.projectId,
    targetKind: ic.targetKind,
    targetId: ic.targetId,
    revision: ic.revision,
    mimeType: ic.mimeType,
    width: ic.width,
    height: ic.height,
    byteSize: ic.byteSize,
    dataUrl: ic.dataUrl,
    updatedAt: ic.updatedAt,
  };
}

export function serializeEditorEmailDoc(rec: EditorEmailRecord): Record<string, unknown> {
  return {
    email: rec.email.trim().toLowerCase(),
    uid: rec.uid ?? null,
    active: Boolean(rec.active),
    addedByUid: rec.addedByUid,
    updatedAt: rec.updatedAt,
  };
}

export function serializeUserProfileDoc(prof: UserProfile): Record<string, unknown> {
  return {
    ownerUid: prof.ownerUid,
    displayName: prof.displayName,
    bio: prof.bio ?? '',
    links: (prof.links ?? []).map((l) => ({ label: l.label, url: l.url })),
    isPublic: Boolean(prof.isPublic),
    iconRevision: prof.iconRevision ?? 0,
    avatarPreset: prof.avatarPreset ?? 'user',
    currentChallenge: prof.currentChallenge ?? '',
    availabilityStatus: prof.availabilityStatus ?? 'unset',
    updatedAt: prof.updatedAt,
  };
}

export function serializeProfileIconDoc(ic: ProfileIconDoc): Record<string, unknown> {
  return {
    ownerUid: ic.ownerUid,
    isPublic: Boolean(ic.isPublic),
    revision: ic.revision,
    mimeType: ic.mimeType,
    width: ic.width,
    height: ic.height,
    byteSize: ic.byteSize,
    dataUrl: ic.dataUrl,
    updatedAt: ic.updatedAt,
  };
}

export function serializeInvitationDoc(inv: AccountInvitation): Record<string, unknown> {
  return {
    id: inv.id,
    projectId: inv.projectId,
    projectName: inv.projectName,
    personId: inv.personId,
    personDisplayName: inv.personDisplayName,
    targetEmail: inv.targetEmail.trim().toLowerCase(),
    status: inv.status,
    createdByUid: inv.createdByUid,
    approvedByUid: inv.approvedByUid ?? null,
    createdAt: inv.createdAt,
    updatedAt: inv.updatedAt,
  };
}

// ============================================================================
// 個別コレクションからの安全な読み込み
// ============================================================================

async function loadSingleProjectBundle(
  db: Firestore,
  project: Project,
  actor: AuthActor
): Promise<ProjectBundle> {
  const pid = project.id;
  const adminUids = Array.isArray(project.adminUids) ? project.adminUids : [];

  const [groupsSnap, peopleSnap, membershipsSnap, relsSnap, diagramsSnap, iconsSnap] =
    await Promise.all([
      getDocs(collection(db, 'projects', pid, 'groups')),
      getDocs(collection(db, 'projects', pid, 'people')),
      getDocs(collection(db, 'projects', pid, 'memberships')),
      getDocs(collection(db, 'projects', pid, 'relationships')),
      getDocs(collection(db, 'projects', pid, 'diagrams')),
      getDocs(collection(db, 'projects', pid, 'projectIcons')),
    ]);

  const groups = groupsSnap.docs
    .map((d) => d.data() as Group)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  // ログイン済みメンバーのみ、メンバー限定リンク（groupPrivateDetails）を取得
  if (actor.uid) {
    try {
      const privSnap = await getDocs(collection(db, 'projects', pid, 'groupPrivateDetails'));
      const privMap = new Map<string, Group['memberLinks']>();
      for (const d of privSnap.docs) {
        const data = d.data() as { groupId?: string; memberLinks?: Group['memberLinks'] };
        privMap.set(data.groupId || d.id, data.memberLinks ?? []);
      }
      for (const g of groups) {
        const ml = privMap.get(g.id);
        if (ml) g.memberLinks = ml;
      }
    } catch {
      // ignore if not permitted
    }
  }
  const people = peopleSnap.docs.map((d) => d.data() as Person);
  const memberships = membershipsSnap.docs.map((d) => d.data() as Membership);
  const relationships = relsSnap.docs.map((d) => d.data() as Relationship);
  const diagrams = diagramsSnap.docs
    .map((d) => d.data() as Diagram)
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const projectIcons: Record<string, ProjectIconDoc> = {};
  for (const d of iconsSnap.docs) {
    const ic = d.data() as ProjectIconDoc;
    projectIcons[ic.id] = ic;
  }

  // editorEmails は管理者のみ一覧取得可能（一般ユーザーは自分のメール1件だけ確認）
  let editorEmails: EditorEmailRecord[] = [];
  const isDirectAdmin = Boolean(
    actor.uid &&
      (actor.isOperator || project.ownerUid === actor.uid || adminUids.includes(actor.uid))
  );
  if (isDirectAdmin) {
    try {
      const eeSnap = await getDocs(collection(db, 'projects', pid, 'editorEmails'));
      editorEmails = eeSnap.docs.map((d) => d.data() as EditorEmailRecord);
    } catch {
      editorEmails = [];
    }
  } else if (actor.uid && actor.email && actor.emailVerified) {
    try {
      const myEmailDoc = await getDoc(
        doc(db, 'projects', pid, 'editorEmails', actor.email.trim().toLowerCase())
      );
      if (myEmailDoc.exists()) {
        const rec = myEmailDoc.data() as EditorEmailRecord;
        editorEmails = [rec];
        if (rec.active) {
          // 旧メールベースの管理者なら全件取得も試行
          try {
            const eeSnap = await getDocs(collection(db, 'projects', pid, 'editorEmails'));
            editorEmails = eeSnap.docs.map((d) => d.data() as EditorEmailRecord);
          } catch {
            // keep self record
          }
        }
      }
    } catch {
      editorEmails = [];
    }
  }

  return {
    project: { ...project, adminUids },
    groups,
    people,
    memberships,
    relationships,
    diagrams,
    editorEmails,
    adminUids,
    projectIcons,
  };
}

export async function loadWorkspaceFromFirestore(
  db: Firestore,
  actor: AuthActor,
  requestedProjectId: string | null
): Promise<FirestoreWorkspaceSnapshot> {
  const projectDocsMap = new Map<string, Project>();

  // 1. URL指定プロジェクトがあれば単一取得（公開プロジェクトなら未ログインでも取得可能）
  if (requestedProjectId) {
    try {
      const snap = await getDoc(doc(db, 'projects', requestedProjectId));
      if (snap.exists()) {
        const p = snap.data() as Project;
        projectDocsMap.set(p.id, p);
      }
    } catch (err) {
      console.warn('Failed to fetch requested project:', requestedProjectId, err);
    }
  }

  // 2. ログイン済みなら、自分がオーナー・管理者・運営のプロジェクト一覧を取得
  if (actor.uid) {
    const queries: Promise<void>[] = [];
    if (actor.isOperator) {
      queries.push(
        getDocs(collection(db, 'projects'))
          .then((snap) => {
            for (const d of snap.docs) {
              const p = d.data() as Project;
              projectDocsMap.set(p.id, p);
            }
          })
          .catch((err) => console.warn('Operator project list warning:', err))
      );
    } else {
      queries.push(
        getDocs(query(collection(db, 'projects'), where('ownerUid', '==', actor.uid)))
          .then((snap) => {
            for (const d of snap.docs) {
              const p = d.data() as Project;
              projectDocsMap.set(p.id, p);
            }
          })
          .catch((err) => console.warn('Owner project list warning:', err))
      );
      queries.push(
        getDocs(
          query(collection(db, 'projects'), where('adminUids', 'array-contains', actor.uid))
        )
          .then((snap) => {
            for (const d of snap.docs) {
              const p = d.data() as Project;
              projectDocsMap.set(p.id, p);
            }
          })
          .catch((err) => console.warn('Admin project list warning:', err))
      );
    }
    await Promise.all(queries);
  }

  // 3. 各プロジェクトのサブコレクションを並列ロード
  const projects: Record<string, ProjectBundle> = {};
  await Promise.all(
    Array.from(projectDocsMap.values()).map(async (proj) => {
      try {
        projects[proj.id] = await loadSingleProjectBundle(db, proj, actor);
      } catch (err) {
        console.warn('Failed to load project bundle:', proj.id, err);
      }
    })
  );

  // 4. 公開プロフィール・公開アイコン（＋ログイン本人の非公開プロフィール・アイコン）を取得
  const userProfiles: Record<string, UserProfile> = {};
  const profileIcons: Record<string, ProfileIconDoc> = {};

  const profileTasks: Promise<void>[] = [
    getDocs(query(collection(db, 'userProfiles'), where('isPublic', '==', true)))
      .then((snap) => {
        for (const d of snap.docs) {
          const prof = d.data() as UserProfile;
          userProfiles[prof.ownerUid] = prof;
        }
      })
      .catch((err) => console.warn('Public profiles fetch warning:', err)),
    getDocs(query(collection(db, 'profileIcons'), where('isPublic', '==', true)))
      .then((snap) => {
        for (const d of snap.docs) {
          const ic = d.data() as ProfileIconDoc;
          profileIcons[ic.ownerUid] = ic;
        }
      })
      .catch((err) => console.warn('Public profile icons fetch warning:', err)),
  ];

  if (actor.uid) {
    const myUid = actor.uid;
    profileTasks.push(
      getDoc(doc(db, 'userProfiles', myUid))
        .then((snap) => {
          if (snap.exists()) {
            const prof = snap.data() as UserProfile;
            userProfiles[prof.ownerUid] = prof;
          }
        })
        .catch(() => {})
    );
    profileTasks.push(
      getDoc(doc(db, 'profileIcons', myUid))
        .then((snap) => {
          if (snap.exists()) {
            const ic = snap.data() as ProfileIconDoc;
            profileIcons[ic.ownerUid] = ic;
          }
        })
        .catch(() => {})
    );
  }

  // 5. 招待（ログイン済み本人の招待 + 管理中プロジェクトの招待）＆ 自分だけの関係性メモ
  const invitationsMap = new Map<string, AccountInvitation>();
  const privateNotesByUid: Record<string, Record<string, PrivatePersonNote>> = {};
  if (actor.uid) {
    const myUid = actor.uid;
    profileTasks.push(
      getDocs(collection(db, 'userPrivateNotes', myUid, 'personNotes'))
        .then((snap) => {
          const map: Record<string, PrivatePersonNote> = {};
          for (const d of snap.docs) {
            const note = d.data() as PrivatePersonNote;
            map[note.targetPersonId || d.id] = note;
          }
          privateNotesByUid[myUid] = map;
        })
        .catch(() => {})
    );
    if (actor.email && actor.emailVerified) {
      profileTasks.push(
        getDocs(
          query(
            collection(db, 'invitations'),
            where('targetEmail', '==', actor.email.trim().toLowerCase())
          )
        )
          .then((snap) => {
            for (const d of snap.docs) {
              const inv = d.data() as AccountInvitation;
              invitationsMap.set(inv.id, inv);
            }
          })
          .catch(() => {})
      );
    }
    for (const bundle of Object.values(projects)) {
      if (evaluateProjectAccess(actor, bundle).isAdmin) {
        profileTasks.push(
          getDocs(query(collection(db, 'invitations'), where('projectId', '==', bundle.project.id)))
            .then((snap) => {
              for (const d of snap.docs) {
                const inv = d.data() as AccountInvitation;
                invitationsMap.set(inv.id, inv);
              }
            })
            .catch(() => {})
        );
      }
    }
  }

  await Promise.all(profileTasks);

  return {
    projects,
    userProfiles,
    profileIcons,
    invitations: Array.from(invitationsMap.values()),
    privateNotesByUid,
  };
}

// ============================================================================
// 状態差分を個別コレクションへ安全にバッチ同期（参照整合性・ルール順序を保証）
// ============================================================================

async function commitBatchedOps(
  db: Firestore,
  ops: Array<(batch: WriteBatch) => void>
): Promise<void> {
  if (ops.length === 0) return;
  const CHUNK_SIZE = 400;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function syncStoreDiffToFirestore(
  db: Firestore,
  prev: FirestoreWorkspaceSnapshot,
  next: FirestoreWorkspaceSnapshot,
  actor: AuthActor
): Promise<void> {
  // ステージごとに順序を保ってコミット（firestore.rules の exists() / getAfter() 要件を満たす）
  const stage1ProjectsAndLargeGroups: Array<(b: WriteBatch) => void> = [];
  const stage2SmallGroups: Array<(b: WriteBatch) => void> = [];
  const stage3PeopleAndInvitations: Array<(b: WriteBatch) => void> = [];
  const stage4Dependents: Array<(b: WriteBatch) => void> = [];
  const stage5ProfileAndIcon: Array<(b: WriteBatch) => void> = [];

  // 削除は子から親への逆順
  const delStage1MembershipsAndRels: Array<(b: WriteBatch) => void> = [];
  const delStage2People: Array<(b: WriteBatch) => void> = [];
  const delStage3SmallGroups: Array<(b: WriteBatch) => void> = [];
  const delStage4LargeGroupsAndMisc: Array<(b: WriteBatch) => void> = [];
  const delStage5Projects: Array<(b: WriteBatch) => void> = [];

  const allProjectIds = new Set([
    ...Object.keys(prev.projects),
    ...Object.keys(next.projects),
  ]);

  for (const pid of allProjectIds) {
    const prevB = prev.projects[pid];
    const nextB = next.projects[pid];

    // プロジェクト丸ごと削除
    if (prevB && !nextB) {
      for (const m of prevB.memberships) {
        delStage1MembershipsAndRels.push((b) =>
          b.delete(doc(db, 'projects', pid, 'memberships', m.id))
        );
      }
      for (const r of prevB.relationships) {
        delStage1MembershipsAndRels.push((b) =>
          b.delete(doc(db, 'projects', pid, 'relationships', r.id))
        );
      }
      for (const p of prevB.people) {
        delStage2People.push((b) => b.delete(doc(db, 'projects', pid, 'people', p.id)));
      }
      for (const g of prevB.groups) {
        if (g.kind === 'small') {
          delStage3SmallGroups.push((b) => b.delete(doc(db, 'projects', pid, 'groups', g.id)));
        } else {
          delStage4LargeGroupsAndMisc.push((b) =>
            b.delete(doc(db, 'projects', pid, 'groups', g.id))
          );
        }
      }
      for (const d of prevB.diagrams) {
        delStage4LargeGroupsAndMisc.push((b) =>
          b.delete(doc(db, 'projects', pid, 'diagrams', d.id))
        );
      }
      for (const icId of Object.keys(prevB.projectIcons)) {
        delStage4LargeGroupsAndMisc.push((b) =>
          b.delete(doc(db, 'projects', pid, 'projectIcons', icId))
        );
      }
      for (const ee of prevB.editorEmails) {
        delStage4LargeGroupsAndMisc.push((b) =>
          b.delete(doc(db, 'projects', pid, 'editorEmails', ee.email.trim().toLowerCase()))
        );
      }
      delStage5Projects.push((b) => b.delete(doc(db, 'projects', pid)));
      continue;
    }

    if (!nextB) continue;

    const access = evaluateProjectAccess(actor, nextB);
    const prevProjSerialized = prevB ? serializeProjectDoc(prevB) : null;
    const nextProjSerialized = serializeProjectDoc(nextB);

    if (!prevB || !deepEqual(prevProjSerialized, nextProjSerialized)) {
      if (access.isAdmin || actor.isOperator) {
        stage1ProjectsAndLargeGroups.push((b) =>
          b.set(doc(db, 'projects', pid), nextProjSerialized)
        );
      }
    }

    // groups 差分（管理者またはグループオーナーが編集したグループを保存）
    const prevGroups = new Map((prevB?.groups ?? []).map((g) => [g.id, g]));
    const nextGroups = new Map(nextB.groups.map((g) => [g.id, g]));
    for (const [gid, g] of nextGroups) {
      const pg = prevGroups.get(gid);
      if (!pg || !deepEqual(pg, g)) {
        const canEditThisGroup = access.isAdmin || (pg ? canEditGroup(actor, pg, nextB) : false);
        if (!canEditThisGroup) continue;
        const serialized = serializeGroupDoc(g);
        if (g.kind === 'large') {
          stage1ProjectsAndLargeGroups.push((b) =>
            b.set(doc(db, 'projects', pid, 'groups', gid), serialized)
          );
        } else {
          stage2SmallGroups.push((b) =>
            b.set(doc(db, 'projects', pid, 'groups', gid), serialized)
          );
        }
        // メンバー限定リンクも同期
        const prevMemberLinks = pg?.memberLinks ?? [];
        const nextMemberLinks = g.memberLinks ?? [];
        if (!deepEqual(prevMemberLinks, nextMemberLinks)) {
          stage4Dependents.push((b) =>
            b.set(
              doc(db, 'projects', pid, 'groupPrivateDetails', gid),
              serializeGroupPrivateDetailsDoc(g)
            )
          );
        }
      }
    }
    if (access.isAdmin) {
      for (const [gid, pg] of prevGroups) {
        if (!nextGroups.has(gid)) {
          delStage4LargeGroupsAndMisc.push((b) =>
            b.delete(doc(db, 'projects', pid, 'groupPrivateDetails', gid))
          );
          if (pg.kind === 'small') {
            delStage3SmallGroups.push((b) => b.delete(doc(db, 'projects', pid, 'groups', gid)));
          } else {
            delStage4LargeGroupsAndMisc.push((b) =>
              b.delete(doc(db, 'projects', pid, 'groups', gid))
            );
          }
        }
      }
    }

    // people 差分
    const prevPeople = new Map((prevB?.people ?? []).map((p) => [p.id, p]));
    const nextPeople = new Map(nextB.people.map((p) => [p.id, p]));
    for (const [personId, p] of nextPeople) {
      const pp = prevPeople.get(personId);
      if (!pp || !deepEqual(pp, p)) {
        const serialized = serializePersonDoc(p);
        stage3PeopleAndInvitations.push((b) =>
          b.set(doc(db, 'projects', pid, 'people', personId), serialized)
        );
      }
    }
    for (const [personId] of prevPeople) {
      if (!nextPeople.has(personId)) {
        delStage2People.push((b) => b.delete(doc(db, 'projects', pid, 'people', personId)));
      }
    }

    // memberships 差分
    const prevMems = new Map((prevB?.memberships ?? []).map((m) => [m.id, m]));
    const nextMems = new Map(nextB.memberships.map((m) => [m.id, m]));
    for (const [mid, m] of nextMems) {
      const pm = prevMems.get(mid);
      if (!pm || !deepEqual(pm, m)) {
        const serialized = serializeMembershipDoc(m);
        stage4Dependents.push((b) =>
          b.set(doc(db, 'projects', pid, 'memberships', mid), serialized)
        );
      }
    }
    for (const [mid] of prevMems) {
      if (!nextMems.has(mid)) {
        delStage1MembershipsAndRels.push((b) =>
          b.delete(doc(db, 'projects', pid, 'memberships', mid))
        );
      }
    }

    // relationships 差分
    const prevRels = new Map((prevB?.relationships ?? []).map((r) => [r.id, r]));
    const nextRels = new Map(nextB.relationships.map((r) => [r.id, r]));
    for (const [rid, r] of nextRels) {
      const pr = prevRels.get(rid);
      if (!pr || !deepEqual(pr, r)) {
        const serialized = serializeRelationshipDoc(r);
        stage4Dependents.push((b) =>
          b.set(doc(db, 'projects', pid, 'relationships', rid), serialized)
        );
      }
    }
    for (const [rid] of prevRels) {
      if (!nextRels.has(rid)) {
        delStage1MembershipsAndRels.push((b) =>
          b.delete(doc(db, 'projects', pid, 'relationships', rid))
        );
      }
    }

    // diagrams 差分（管理者のみ Firestore へ保存）
    if (access.isAdmin) {
      const prevDiags = new Map((prevB?.diagrams ?? []).map((d) => [d.id, d]));
      const nextDiags = new Map(nextB.diagrams.map((d) => [d.id, d]));
      for (const [did, d] of nextDiags) {
        const pd = prevDiags.get(did);
        if (!pd || !deepEqual(pd, d)) {
          const serialized = serializeDiagramDoc(d);
          stage4Dependents.push((b) =>
            b.set(doc(db, 'projects', pid, 'diagrams', did), serialized)
          );
        }
      }
      for (const [did] of prevDiags) {
        if (!nextDiags.has(did)) {
          delStage4LargeGroupsAndMisc.push((b) =>
            b.delete(doc(db, 'projects', pid, 'diagrams', did))
          );
        }
      }

      // projectIcons 差分
      const prevIcons = prevB?.projectIcons ?? {};
      const nextIcons = nextB.projectIcons ?? {};
      for (const [icId, ic] of Object.entries(nextIcons)) {
        if (!prevIcons[icId] || !deepEqual(prevIcons[icId], ic)) {
          const serialized = serializeProjectIconDoc(ic);
          stage4Dependents.push((b) =>
            b.set(doc(db, 'projects', pid, 'projectIcons', icId), serialized)
          );
        }
      }
      for (const icId of Object.keys(prevIcons)) {
        if (!nextIcons[icId]) {
          delStage4LargeGroupsAndMisc.push((b) =>
            b.delete(doc(db, 'projects', pid, 'projectIcons', icId))
          );
        }
      }

      // editorEmails 差分
      const prevEE = new Map(
        (prevB?.editorEmails ?? []).map((e) => [e.email.trim().toLowerCase(), e])
      );
      const nextEE = new Map(
        nextB.editorEmails.map((e) => [e.email.trim().toLowerCase(), e])
      );
      for (const [emailKey, rec] of nextEE) {
        const pe = prevEE.get(emailKey);
        if (!pe || !deepEqual(pe, rec)) {
          const serialized = serializeEditorEmailDoc(rec);
          stage4Dependents.push((b) =>
            b.set(doc(db, 'projects', pid, 'editorEmails', emailKey), serialized)
          );
        }
      }
      for (const [emailKey] of prevEE) {
        if (!nextEE.has(emailKey)) {
          delStage4LargeGroupsAndMisc.push((b) =>
            b.delete(doc(db, 'projects', pid, 'editorEmails', emailKey))
          );
        }
      }
    }
  }

  // invitations 差分（people の linkedUid 承認と同一バッチでコミット）
  const prevInvs = new Map(prev.invitations.map((i) => [i.id, i]));
  const nextInvs = new Map(next.invitations.map((i) => [i.id, i]));
  for (const [invId, inv] of nextInvs) {
    const pi = prevInvs.get(invId);
    if (!pi || !deepEqual(pi, inv)) {
      const serialized = serializeInvitationDoc(inv);
      stage3PeopleAndInvitations.push((b) => b.set(doc(db, 'invitations', invId), serialized));
    }
  }
  for (const [invId] of prevInvs) {
    if (!nextInvs.has(invId)) {
      delStage4LargeGroupsAndMisc.push((b) => b.delete(doc(db, 'invitations', invId)));
    }
  }

  // userProfiles & profileIcons 差分（本人のみ・同一バッチで isPublic 整合性を保証）
  if (actor.uid) {
    const uid = actor.uid;
    const prevProf = prev.userProfiles[uid];
    const nextProf = next.userProfiles[uid];
    if (nextProf && (!prevProf || !deepEqual(prevProf, nextProf))) {
      const serialized = serializeUserProfileDoc(nextProf);
      stage5ProfileAndIcon.push((b) => b.set(doc(db, 'userProfiles', uid), serialized));
    }

    const prevIcon = prev.profileIcons[uid];
    const nextIcon = next.profileIcons[uid];
    if (nextIcon && (!prevIcon || !deepEqual(prevIcon, nextIcon))) {
      const serialized = serializeProfileIconDoc(nextIcon);
      stage5ProfileAndIcon.push((b) => b.set(doc(db, 'profileIcons', uid), serialized));
    } else if (prevIcon && !nextIcon) {
      stage5ProfileAndIcon.push((b) => b.delete(doc(db, 'profileIcons', uid)));
    }

    // 自分だけの関係性メモ差分（本人のみ）
    const prevNotes = prev.privateNotesByUid?.[uid] ?? {};
    const nextNotes = next.privateNotesByUid?.[uid] ?? {};
    for (const [targetPersonId, note] of Object.entries(nextNotes)) {
      if (!prevNotes[targetPersonId] || !deepEqual(prevNotes[targetPersonId], note)) {
        stage5ProfileAndIcon.push((b) =>
          b.set(doc(db, 'userPrivateNotes', uid, 'personNotes', targetPersonId), {
            targetPersonId: note.targetPersonId,
            memo: note.memo,
            tags: note.tags,
            sourceHandle: note.sourceHandle ?? null,
            targetHandle: note.targetHandle ?? null,
            updatedAt: note.updatedAt,
          })
        );
      }
    }
    for (const targetPersonId of Object.keys(prevNotes)) {
      if (!nextNotes[targetPersonId]) {
        stage5ProfileAndIcon.push((b) =>
          b.delete(doc(db, 'userPrivateNotes', uid, 'personNotes', targetPersonId))
        );
      }
    }
  }

  // 順番にバッチ実行（作成/更新 → 削除）
  await commitBatchedOps(db, stage1ProjectsAndLargeGroups);
  await commitBatchedOps(db, stage2SmallGroups);
  await commitBatchedOps(db, stage3PeopleAndInvitations);
  await commitBatchedOps(db, stage4Dependents);
  await commitBatchedOps(db, stage5ProfileAndIcon);

  await commitBatchedOps(db, delStage1MembershipsAndRels);
  await commitBatchedOps(db, delStage2People);
  await commitBatchedOps(db, delStage3SmallGroups);
  await commitBatchedOps(db, delStage4LargeGroupsAndMisc);
  await commitBatchedOps(db, delStage5Projects);
}
