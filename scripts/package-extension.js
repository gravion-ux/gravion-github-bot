'use strict';

// Reproducible editor-extension packager: builds a .vsix (a zip with the
// extension/ prefix plus VSIX manifest files) using only Node built-ins.
// No network, no extra dependencies, fixed timestamps so the same source
// produces the same bytes. Publishing to a marketplace is a separate,
// owner-only step; this script only produces and validates the package.

const fs = require('node:fs');
const path = require('node:path');

const EXT_DIR = path.join(__dirname, '..', 'editors', 'vscode');
const FILES = ['package.json', 'extension.js', 'findings.js', 'README.md',
  'CHANGELOG.md', 'LICENSE', 'icon.png'];

// CRC-32 (IEEE) table.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff];
  return (crc ^ -1) >>> 0;
}

// Minimal zip writer: stored (uncompressed) entries, fixed DOS timestamp
// (2026-01-01) for reproducibility.
function buildZip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x5c21, 12); // date 2026-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, data);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(0, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x5c21, 14);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(data.length, 24);
    header.writeUInt16LE(nameBuf.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const centralSize = central.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, ...central, end]);
}

function validateManifest(manifest) {
  const problems = [];
  for (const field of ['name', 'publisher', 'version', 'displayName',
    'description', 'license', 'main', 'icon']) {
    if (!manifest[field]) problems.push(`missing ${field}`);
  }
  if (!manifest.engines?.vscode) problems.push('missing engines.vscode');
  if (!manifest.repository?.url) problems.push('missing repository.url');
  if (!Array.isArray(manifest.categories) || !manifest.categories.length) {
    problems.push('missing categories');
  }
  if (!manifest.contributes?.commands?.length) problems.push('no commands contributed');
  return problems;
}

function vsixManifest(manifest) {
  return `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="${manifest.name}" Version="${manifest.version}" Publisher="${manifest.publisher}"/>
    <DisplayName>${manifest.displayName}</DisplayName>
    <Description xml:space="preserve">${manifest.description}</Description>
    <Tags>${(manifest.keywords || []).join(',')}</Tags>
    <Categories>${manifest.categories.join(',')}</Categories>
    <GalleryFlags>Public</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${manifest.engines.vscode}"/>
      <Property Id="Microsoft.VisualStudio.Services.Links.Source" Value="${manifest.repository.url}"/>
    </Properties>
    <License>extension/LICENSE</License>
    <Icon>extension/icon.png</Icon>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/icon.png" Addressable="true"/>
  </Assets>
</PackageManifest>
`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".png" ContentType="image/png"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Override PartName="/extension/LICENSE" ContentType="text/plain"/>
</Types>
`;

function packageExtension({ outDir = EXT_DIR } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT_DIR, 'package.json'), 'utf8'));
  const problems = validateManifest(manifest);
  if (problems.length) throw new Error(`invalid extension manifest: ${problems.join('; ')}`);
  const entries = [
    { name: '[Content_Types].xml', data: Buffer.from(CONTENT_TYPES) },
    { name: 'extension.vsixmanifest', data: Buffer.from(vsixManifest(manifest)) },
    ...FILES.map((file) => ({ name: `extension/${file}`,
      data: fs.readFileSync(path.join(EXT_DIR, file)) })),
  ];
  const zip = buildZip(entries);
  const outFile = path.join(outDir, `${manifest.name}-${manifest.version}.vsix`);
  fs.writeFileSync(outFile, zip);
  return { outFile, bytes: zip.length, entries: entries.map((e) => e.name),
    name: manifest.name, version: manifest.version };
}

if (require.main === module) {
  const result = packageExtension();
  console.log(JSON.stringify(result, null, 2));
}

module.exports = { packageExtension, validateManifest, buildZip, crc32, FILES };
