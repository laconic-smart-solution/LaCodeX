import { DiffEditor, Editor, type OnMount, type BeforeMount } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import { useSettingsStore } from '@/stores/settings';
import { useUiStore } from '@/stores/ui';
import { ensureMonacoConfigured, languageFromPath } from './monacoSetup';

ensureMonacoConfigured();

const AURORA_THEME = 'laconic-aurora';

/** Dark editor theme matching the app's aurora palette (violet keywords, cyan types, mint strings). */
function defineAuroraTheme(monaco: Parameters<BeforeMount>[0]) {
  monaco.editor.defineTheme(AURORA_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'comment', foreground: '6b7399', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'b4a5ff' },
      { token: 'string', foreground: '7ee8c0' },
      { token: 'number', foreground: 'ffb38a' },
      { token: 'type', foreground: '67e3f9' },
      { token: 'type.identifier', foreground: '67e3f9' },
      { token: 'function', foreground: '8fb8ff' },
      { token: 'delimiter', foreground: '9aa3c7' },
      { token: 'tag', foreground: 'b4a5ff' },
      { token: 'attribute.name', foreground: '67e3f9' },
    ],
    colors: {
      'editor.background': '#0b0c10',
      'editor.foreground': '#e6e9ff',
      'editorLineNumber.foreground': '#3b4170',
      'editorLineNumber.activeForeground': '#b4a5ff',
      'editor.lineHighlightBackground': '#8b7bff12',
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': '#7c5cff55',
      'editor.inactiveSelectionBackground': '#7c5cff2a',
      'editorCursor.foreground': '#67e3f9',
      'editorIndentGuide.background1': '#1a1e3a',
      'editorIndentGuide.activeBackground1': '#3b4170',
      'editorGutter.background': '#0b0c10',
      'editorWidget.background': '#15161c',
      'editorWidget.border': '#2a2f55',
      'scrollbarSlider.background': '#7c5cff33',
      'scrollbarSlider.hoverBackground': '#7c5cff55',
      'diffEditor.insertedTextBackground': '#34d39926',
      'diffEditor.removedTextBackground': '#fb4d6d26',
    },
  });
}

export interface MonacoCodeEditorProps {
  path: string;
  value: string;
  line?: number | null;
  readOnly?: boolean;
  onChange: (value: string) => void;
  onSave: () => void;
}

export function MonacoCodeEditor({
  path,
  value,
  line,
  readOnly = false,
  onChange,
  onSave,
}: MonacoCodeEditorProps) {
  const theme = useUiStore((s) => s.theme);
  const codeFontSize = useSettingsStore((s) => s.codeFontSize);
  const onSaveRef = useRef(onSave);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const monacoTheme = theme === 'light' ? 'vs' : AURORA_THEME;
  const language = languageFromPath(path);

  const handleMount: OnMount = (editor, monacoInstance) => {
    editorRef.current = editor;
    editor.addCommand(monacoInstance.KeyMod.CtrlCmd | monacoInstance.KeyCode.KeyS, () => {
      onSaveRef.current();
    });
    if (line && line > 0) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.focus();
    }
  };

  useEffect(() => {
    const editor = editorRef.current;
    if (editor && line && line > 0) {
      editor.revealLineInCenter(line);
      editor.setPosition({ lineNumber: line, column: 1 });
      editor.focus();
    }
  }, [line, path]);

  return (
    <Editor
      height="100%"
      path={path}
      language={language}
      value={value}
      theme={monacoTheme}
      beforeMount={defineAuroraTheme}
      onChange={(v) => onChange(v ?? '')}
      onMount={handleMount}
      options={{
        readOnly,
        minimap: { enabled: false },
        fontSize: codeFontSize,
        lineNumbers: 'on',
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 2,
        wordWrap: 'off',
      }}
    />
  );
}

export interface MonacoDiffViewProps {
  original: string;
  modified: string;
  path: string;
}

export function MonacoDiffView({ original, modified, path }: MonacoDiffViewProps) {
  const theme = useUiStore((s) => s.theme);
  const codeFontSize = useSettingsStore((s) => s.codeFontSize);
  const monacoTheme = theme === 'light' ? 'vs' : AURORA_THEME;
  const language = languageFromPath(path);

  return (
    <DiffEditor
      height="100%"
      original={original}
      modified={modified}
      language={language}
      theme={monacoTheme}
      beforeMount={defineAuroraTheme}
      options={{
        readOnly: true,
        renderSideBySide: true,
        minimap: { enabled: false },
        fontSize: codeFontSize,
        automaticLayout: true,
        scrollBeyondLastLine: false,
      }}
    />
  );
}
