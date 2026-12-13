; Optional Inno Setup wrapper — only needed if you prefer Inno over electron-builder's NSIS target.
; It installs the portable build produced by `npm run dist:portable`.
; Build: iscc installer\setup.iss   (expects dist\WitanimeQueue-Portable-1.0.0.exe)

#define AppName "Witanime Queue"
#define AppVersion "1.0.0"
#define AppPublisher "DALI951"
#define AppExe "WitanimeQueue-Portable-" + AppVersion + ".exe"

[Setup]
AppId={{8E4C1B36-6E2B-4E2F-9F93-WITANIMEQUEUE}}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
OutputDir=..\dist-inno
OutputBaseFilename=WitanimeQueue-Inno-Setup-{#AppVersion}
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\{#AppName}.exe

[Files]
Source: "..\dist\{#AppExe}"; DestDir: "{app}"; DestName: "{#AppName}.exe"; Flags: ignoreversion
Source: "..\dist-extension\WitanimeQueue-Extension-{#AppVersion}.zip"; DestDir: "{app}\extension"; Flags: ignoreversion skipifsourcedoesntexist

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\{#AppName}.exe"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppName}.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Shortcuts:"

[Run]
Filename: "{app}\{#AppName}.exe"; Description: "Launch {#AppName}"; Flags: nowait postinstall skipifsilent
