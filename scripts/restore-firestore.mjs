import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'kizuna-ax';
const BASE_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function toFirestoreValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFirestoreValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) fields[k] = toFirestoreValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFirestoreFields(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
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

async function writeDoc(docPath, data, token) {
  const encodedPath = docPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const res = await fetch(`${BASE_URL}/${encodedPath}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: toFirestoreFields(data) }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Firestore PATCH ${docPath} failed (${res.status}): ${text}`);
  }
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const includeOperators = process.argv.includes('--include-operators');
  const backupFile = args[0];

  if (!backupFile) {
    console.error('Usage: npm run restore:db -- backups/firestore_backup_XXXX.json [--include-operators]');
    process.exit(1);
  }

  const resolvedPath = path.resolve(process.cwd(), backupFile);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Backup file not found: ${resolvedPath}`);
  }

  const backup = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
  if (backup.app !== 'KizunaMap' || !backup.projects) {
    throw new Error('Invalid KizunaMap Firestore backup file.');
  }

  const token = loadFirebaseCliToken();
  let totalWritten = 0;

  console.log(`Restoring backup '${resolvedPath}' into project '${PROJECT_ID}'...`);

  if (includeOperators && backup.systemConfig?.operators) {
    await writeDoc('systemConfig/operators', backup.systemConfig.operators, token);
    totalWritten++;
    console.log('Restored systemConfig/operators');
  }

  for (const [pid, bundle] of Object.entries(backup.projects || {})) {
    const proj = {
      ...bundle.project,
      adminUids: Array.isArray(bundle.adminUids)
        ? bundle.adminUids
        : Array.isArray(bundle.project?.adminUids)
          ? bundle.project.adminUids
          : [],
    };
    await writeDoc(`projects/${pid}`, proj, token);
    totalWritten++;

    const groups = bundle.groups || [];
    for (const g of groups.filter((x) => x.kind === 'large')) {
      await writeDoc(`projects/${pid}/groups/${g.id}`, g, token);
      totalWritten++;
    }
    for (const g of groups.filter((x) => x.kind === 'small')) {
      await writeDoc(`projects/${pid}/groups/${g.id}`, g, token);
      totalWritten++;
    }
    for (const p of bundle.people || []) {
      await writeDoc(`projects/${pid}/people/${p.id}`, p, token);
      totalWritten++;
    }
    for (const m of bundle.memberships || []) {
      await writeDoc(`projects/${pid}/memberships/${m.id}`, m, token);
      totalWritten++;
    }
    for (const r of bundle.relationships || []) {
      await writeDoc(`projects/${pid}/relationships/${r.id}`, r, token);
      totalWritten++;
    }
    for (const d of bundle.diagrams || []) {
      await writeDoc(`projects/${pid}/diagrams/${d.id}`, d, token);
      totalWritten++;
    }
    for (const [icId, ic] of Object.entries(bundle.projectIcons || {})) {
      await writeDoc(`projects/${pid}/projectIcons/${ic.id || icId}`, ic, token);
      totalWritten++;
    }
    for (const ee of bundle.editorEmails || []) {
      const emailKey = ee.email.trim().toLowerCase();
      await writeDoc(`projects/${pid}/editorEmails/${emailKey}`, ee, token);
      totalWritten++;
    }
    console.log(`Restored project ${pid} (${proj.name})`);
  }

  for (const [uid, prof] of Object.entries(backup.userProfiles || {})) {
    await writeDoc(`userProfiles/${uid}`, prof, token);
    totalWritten++;
  }
  for (const [uid, ic] of Object.entries(backup.profileIcons || {})) {
    await writeDoc(`profileIcons/${uid}`, ic, token);
    totalWritten++;
  }
  for (const inv of backup.invitations || []) {
    await writeDoc(`invitations/${inv.id}`, inv, token);
    totalWritten++;
  }

  console.log(`Restore complete! Total documents written: ${totalWritten}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
