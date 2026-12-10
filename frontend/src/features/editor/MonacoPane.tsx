import { DiffEditor, Editor, type OnMount } from '@monaco-editor/react';
import { useEffect, useRef } from 'react';
import { useUiStore } from '@/stores/ui';
import { ensureMonacoConfigured, languageFromPath } from './monacoSetup';

ensureMonacoConfigured();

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
  const onSaveRef = useRef(onSave);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);

  const monacoTheme = theme === 'light' ? 'vs' : 'vs-dark';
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
      onChange={(v) => onChange(v ?? '')}
      onMount={handleMount}
      options={{
        readOnly,
        minimap: { enabled: false },
        fontSize: 13,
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
  const monacoTheme = theme === 'light' ? 'vs' : 'vs-dark';
  const language = languageFromPath(path);

  return (
    <DiffEditor
      height="100%"
      original={original}
      modified={modified}
      language={language}
      theme={monacoTheme}
      options={{
        readOnly: true,
        renderSideBySide: true,
        minimap: { enabled: false },
        fontSize: 13,
        automaticLayout: true,
        scrollBeyondLastLine: false,
      }}
    />
  );
}
