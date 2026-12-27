import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'kizuna-ax';
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function fromFirestoreValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFirestoreValue(v));
  }
  if ('mapValue' in val) {
    const out = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFirestoreValue(v);
    }
    return out;
  }
  return null;
}

function fromFirestoreDoc(docObj) {
  const out = {};
  for (const [k, v] of Object.entries(docObj.fields || {})) {
    out[k] = fromFirestoreValue(v);
  }
  const nameParts = String(docObj.name || '').split('/');
  const docId = decodeURIComponent(nameParts[nameParts.length - 1] || '');
  return { docId, data: out };
}

function loadFirebaseCliToken() {
  const configPath = path.join(os.homedir(), '.config', 'configstore', 'firebase-tools.json');
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Firebase CLI config not found at ${configPath}. Run 'npx firebase login' first.`
    );
  }
  const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  const accessToken = cfg?.tokens?.access_token;
  if (!accessToken) {
    throw new Error('Firebase CLI access_token not found. Run "npx firebase login" first.');
  }
  return accessToken;
}

async function listCollection(collectionPath, token) {
  const encodedPath = collectionPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const docs = [];
  let pageToken = null;

  do {
    const url = new URL(`${BASE_URL}/${encodedPath}`);
    url.searchParams.set('pageSize', '300');
    if (pageToken) url.searchParams.set('pageToken', pageToken);

    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) break;
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Failed to list ${collectionPath} (${res.status}): ${text}`);
    }
    const json = await res.json();
    for (const d of json.documents || []) {
      docs.push(fromFirestoreDoc(d));
    }
    pageToken = json.nextPageToken || null;
  } while (pageToken);

  return docs;
}

async function getSingleDoc(docPath, token) {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const res = await fetch(`${BASE_URL}/${encodedPath}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to get ${docPath} (${res.status}): ${text}`);
  }
  const json = await res.json();
  return fromFirestoreDoc(json).data;
}

async function main() {
  const token = loadFirebaseCliToken();
  const exportedAt = new Date().toISOString();

  console.log(`Starting full Firestore backup for project '${PROJECT_ID}'...`);

  const operators = await getSingleDoc('systemConfig/operators', token);
  const projectEntries = await listCollection('projects', token);

  const projects = {};
  for (const { docId, data: project } of projectEntries) {
    const pid = project.id || docId;
    const [
      groupsEntries,
      peopleEntries,
      membershipsEntries,
      relationshipsEntries,
      diagramsEntries,
      projectIconsEntries,
      editorEmailsEntries,
    ] = await Promise.all([
      listCollection(`projects/${pid}/groups`, token),
      listCollection(`projects/${pid}/people`, token),
      listCollection(`projects/${pid}/memberships`, token),
      listCollection(`projects/${pid}/relationships`, token),
      listCollection(`projects/${pid}/diagrams`, token),
      listCollection(`projects/${pid}/projectIcons`, token),
      listCollection(`projects/${pid}/editorEmails`, token),
    ]);

    const projectIcons = {};
    for (const { docId: icId, data } of projectIconsEntries) {
      projectIcons[data.id || icId] = data;
    }

    projects[pid] = {
      project,
      adminUids: Array.isArray(project.adminUids) ? project.adminUids : [],
      groups: groupsEntries.map((e) => e.data),
      people: peopleEntries.map((e) => e.data),
      memberships: membershipsEntries.map((e) => e.data),
      relationships: relationshipsEntries.map((e) => e.data),
      diagrams: diagramsEntries.map((e) => e.data),
      projectIcons,
      editorEmails: editorEmailsEntries.map((e) => e.data),
    };
  }

  const [userProfileEntries, profileIconEntries, invitationEntries] = await Promise.all([
    listCollection('userProfiles', token),
    listCollection('profileIcons', token),
    listCollection('invitations', token),
  ]);

  const userProfiles = {};
  for (const { docId, data } of userProfileEntries) {
    userProfiles[data.ownerUid || docId] = data;
  }

  const profileIcons = {};
  for (const { docId, data } of profileIconEntries) {
    profileIcons[data.ownerUid || docId] = data;
  }

  const invitations = invitationEntries.map((e) => e.data);

  const backupPayload = {
    schemaVersion: '2.0.0',
    app: 'KizunaMap',
    projectId: PROJECT_ID,
    exportedAt,
    systemConfig: {
      operators,
    },
    projects,
    userProfiles,
    profileIcons,
    invitations,
  };

  const outDir = path.resolve(process.cwd(), 'backups');
  fs.mkdirSync(outDir, { recursive: true });
  const ts = exportedAt.replace(/[:.]/g, '-');
  const outFile = path.join(outDir, `firestore_backup_${ts}.json`);
  fs.writeFileSync(outFile, JSON.stringify(backupPayload, null, 2), 'utf8');

  console.log('Backup complete!');
  console.log(`Saved to: ${outFile}`);
  console.log(`- projects: ${Object.keys(projects).length}`);
  for (const [pid, b] of Object.entries(projects)) {
    console.log(
      `  * ${pid} (${b.project.name}): groups=${b.groups.length}, people=${b.people.length}, memberships=${b.memberships.length}, relationships=${b.relationships.length}, diagrams=${b.diagrams.length}, adminUids=${b.adminUids.length}, editorEmails=${b.editorEmails.length}`
    );
  }
  console.log(`- userProfiles: ${Object.keys(userProfiles).length}`);
  console.log(`- profileIcons: ${Object.keys(profileIcons).length}`);
  console.log(`- invitations: ${invitations.length}`);
  console.log(`- systemConfig/operators: ${operators ? 'included' : 'not found'}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
