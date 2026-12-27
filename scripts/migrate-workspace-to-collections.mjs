import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'kizuna-ax';
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function toFirestoreValue(val) {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

function loadFirebaseCliToken() {
  const configPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  if (!fs.existsSync(configPath)) {
    throw new Error(`Firebase CLI config not found at ${configPath}. Run 'npx firebase login' first.`);
  }
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const accessToken = cfg?.tokens?.access_token;
  if (!accessToken) {
    throw new Error('Firebase CLI access_token not found. Run "npx firebase login" first.');
  }
  return accessToken;
}

async function firestoreRequest(method, docPath, token, body) {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const url = `${BASE_URL}/${encodedPath}`;
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore ${method} ${docPath} failed (${res.status}): ${text}`);
  }
  return res.json();
}

async function writeDoc(docPath, data, token) {
  await firestoreRequest('PATCH', docPath, token, { fields: toFirestoreFields(data) });
}

async function main() {
  const deleteLegacy = process.argv.includes('--delete-legacy');
  const token = loadFirebaseCliToken();

  // 1. 最新の appWorkspace/main_v2 を取得（既に削除済みならローカルバックアップから復元）
  fs.mkdirSync('backups', { recursive: true });
  let rawJson = null;
  try {
    const docData = await firestoreRequest('GET', 'appWorkspace/main_v2', token);
    rawJson = docData?.fields?.payloadJson?.stringValue || null;
    if (rawJson) {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      fs.writeFileSync(`backups/appWorkspace_main_v2_${ts}.json`, rawJson, 'utf8');
      console.log(`Backed up live appWorkspace/main_v2 -> backups/appWorkspace_main_v2_${ts}.json`);
    }
  } catch (err) {
    console.warn('Could not read live appWorkspace/main_v2, falling back to local backup:', err.message);
  }

  if (!rawJson) {
    const fallbackPath = 'backups/appWorkspace_main_v2_pre_migration.json';
    if (!fs.existsSync(fallbackPath)) {
      throw new Error('No source data found in Firestore or local backup.');
    }
    rawJson = fs.readFileSync(fallbackPath, 'utf8');
    console.log(`Loaded source data from ${fallbackPath}`);
  }

  const store = JSON.parse(rawJson);
  let totalWritten = 0;

  // 2. projects とその全サブコレクションを移行
  for (const [pid, bundle] of Object.entries(store.projects || {})) {
    const p = bundle.project;
    const adminUids = Array.isArray(bundle.adminUids)
      ? bundle.adminUids
      : Array.isArray(p.adminUids)
        ? p.adminUids
        : [];

    await writeDoc(
      `projects/${pid}`,
      {
        id: p.id,
        name: p.name,
        description: p.description ?? '',
        ownerUid: p.ownerUid,
        isPublic: Boolean(p.isPublic),
        roleTags: p.roleTags ?? [],
        skillTags: p.skillTags ?? [],
        relationTags: p.relationTags ?? [],
        groupTags: p.groupTags ?? [],
        adminUids,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      },
      token
    );
    totalWritten++;

    // large groups first, then small groups
    const groups = bundle.groups || [];
    for (const g of groups.filter((x) => x.kind === 'large')) {
      await writeDoc(`projects/${pid}/groups/${g.id}`, {
        id: g.id,
        projectId: g.projectId,
        name: g.name,
        kind: g.kind,
        parentGroupId: g.parentGroupId ?? null,
        color: g.color,
        description: g.description ?? '',
        tags: g.tags ?? [],
        iconId: g.iconId ?? null,
        iconRevision: g.iconRevision ?? 0,
        avatarPreset: g.avatarPreset ?? 'building',
        order: g.order ?? 0,
        updatedAt: g.updatedAt,
      }, token);
      totalWritten++;
    }
    for (const g of groups.filter((x) => x.kind === 'small')) {
      await writeDoc(`projects/${pid}/groups/${g.id}`, {
        id: g.id,
        projectId: g.projectId,
        name: g.name,
        kind: g.kind,
        parentGroupId: g.parentGroupId ?? null,
        color: g.color,
        description: g.description ?? '',
        tags: g.tags ?? [],
        iconId: g.iconId ?? null,
        iconRevision: g.iconRevision ?? 0,
        avatarPreset: g.avatarPreset ?? 'building',
        order: g.order ?? 0,
        updatedAt: g.updatedAt,
      }, token);
      totalWritten++;
    }

    for (const person of bundle.people || []) {
      await writeDoc(`projects/${pid}/people/${person.id}`, {
        id: person.id,
        projectId: person.projectId,
        displayName: person.displayName,
        globalRoleIds: person.globalRoleIds ?? [],
        skillIds: person.skillIds ?? [],
        color: person.color,
        projectMemo: person.projectMemo ?? '',
        linkedUid: person.linkedUid ?? null,
        activeInvitationId: person.activeInvitationId ?? null,
        tempIconId: person.tempIconId ?? null,
        tempIconRevision: person.tempIconRevision ?? 0,
        avatarPreset: person.avatarPreset ?? 'user',
        updatedAt: person.updatedAt,
      }, token);
      totalWritten++;
    }

    for (const m of bundle.memberships || []) {
      await writeDoc(`projects/${pid}/memberships/${m.id}`, {
        id: m.id,
        projectId: m.projectId,
        personId: m.personId,
        groupId: m.groupId,
        roleIds: m.roleIds ?? [],
        memo: m.memo ?? '',
        updatedAt: m.updatedAt,
      }, token);
      totalWritten++;
    }

    for (const r of bundle.relationships || []) {
      await writeDoc(`projects/${pid}/relationships/${r.id}`, {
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
      }, token);
      totalWritten++;
    }

    for (const d of bundle.diagrams || []) {
      await writeDoc(`projects/${pid}/diagrams/${d.id}`, {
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
      }, token);
      totalWritten++;
    }

    for (const ic of Object.values(bundle.projectIcons || {})) {
      await writeDoc(`projects/${pid}/projectIcons/${ic.id}`, {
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
      }, token);
      totalWritten++;
    }

    for (const ee of bundle.editorEmails || []) {
      const emailKey = ee.email.trim().toLowerCase();
      await writeDoc(`projects/${pid}/editorEmails/${emailKey}`, {
        email: emailKey,
        uid: ee.uid ?? null,
        active: Boolean(ee.active),
        addedByUid: ee.addedByUid,
        updatedAt: ee.updatedAt,
      }, token);
      totalWritten++;
    }

    console.log(`Migrated project ${pid} (${p.name})`);
  }

  // 3. userProfiles
  for (const [uid, prof] of Object.entries(store.userProfiles || {})) {
    await writeDoc(`userProfiles/${uid}`, {
      ownerUid: prof.ownerUid,
      displayName: prof.displayName,
      bio: prof.bio ?? '',
      links: (prof.links ?? []).map((l) => ({ label: l.label, url: l.url })),
      isPublic: Boolean(prof.isPublic),
      iconRevision: prof.iconRevision ?? 0,
      avatarPreset: prof.avatarPreset ?? 'user',
      updatedAt: prof.updatedAt,
    }, token);
    totalWritten++;
  }
  console.log(`Migrated ${Object.keys(store.userProfiles || {}).length} userProfiles`);

  // 4. profileIcons
  for (const [uid, ic] of Object.entries(store.profileIcons || {})) {
    await writeDoc(`profileIcons/${uid}`, {
      ownerUid: ic.ownerUid,
      isPublic: Boolean(ic.isPublic),
      revision: ic.revision,
      mimeType: ic.mimeType,
      width: ic.width,
      height: ic.height,
      byteSize: ic.byteSize,
      dataUrl: ic.dataUrl,
      updatedAt: ic.updatedAt,
    }, token);
    totalWritten++;
  }
  console.log(`Migrated ${Object.keys(store.profileIcons || {}).length} profileIcons`);

  // 5. invitations
  for (const inv of store.invitations || []) {
    await writeDoc(`invitations/${inv.id}`, {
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
    }, token);
    totalWritten++;
  }
  console.log(`Migrated ${(store.invitations || []).length} invitations`);
  console.log(`Total documents written: ${totalWritten}`);

  if (deleteLegacy) {
    await firestoreRequest('DELETE', 'appWorkspace/main_v2', token);
    console.log('Deleted legacy document: appWorkspace/main_v2');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
