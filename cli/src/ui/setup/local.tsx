import { Box, Text, useInput } from 'ink';
import { useEffect, useState } from 'react';
import type { Brain } from '../../brain/brain.js';
import type { BrainChoice } from '../../config/store.js';
import { type FoundServer, type LocalModel, modelName, parseAddress, SERVER_NAMES } from '../../local/detect.js';
import type { DiskModel } from '../../local/disk.js';
import { StartError } from '../../local/start.js';
import type { Services } from '../../services.js';
import { printable } from '../printable.js';
import { type Option, Select } from '../select.js';
import { TextInput } from '../text-input.js';
import { ERROR, SUCCESS } from '../theme.js';
import { Paragraph } from '../lines.js';

type LocalChoice = Extract<BrainChoice, { kind: 'local' }>;

type Step =
  | { name: 'looking' }
  | { name: 'found'; servers: FoundServer[]; disk: DiskModel[] }
  | { name: 'address'; error?: string }
  | { name: 'checking-address'; url: string }
  | { name: 'starting'; model: DiskModel }
  | { name: 'ready'; brain: Brain; server: string; started: boolean; loadsLater: boolean }
  | { name: 'failed'; model: DiskModel; error: StartError };

type Pick = { type: 'server'; server: FoundServer; model: LocalModel } | { type: 'disk'; model: DiskModel } | { type: 'address' } | { type: 'again' } | { type: 'back' };

const GB = 1024 ** 3;
const gb = (bytes: number) => `${(bytes / GB).toFixed(bytes < 10 * GB ? 1 : 0)} GB`;

export function LocalSetup({ services, restart, onDone, onBack }: { services: Services; restart?: LocalChoice; onDone: (brain: Brain) => void; onBack: () => void }) {
  const { local } = services;
  const restartModel = restart?.file ? { source: 'LM Studio' as const, name: modelName(restart.model), path: restart.file, bytes: 0 } : undefined;
  const [step, setStep] = useState<Step>(restartModel ? { name: 'starting', model: restartModel } : { name: 'looking' });
  const [address, setAddress] = useState('');

  const save = (choice: LocalChoice) => services.config.write({ ...services.config.read(), brain: choice });

  useEffect(() => {
    if (step.name !== 'looking') return;
    let live = true;
    void local.detect().then((servers) => {
      if (live) setStep({ name: 'found', servers, disk: local.scanDisk() });
    });
    return () => {
      live = false;
    };
  }, [step, local]);

  useEffect(() => {
    if (step.name !== 'checking-address') return;
    let live = true;
    void local.detectAt(step.url).then((server) => {
      if (!live) return;
      if (server?.models.length) setStep({ name: 'found', servers: [server], disk: [] });
      else setStep({ name: 'address', error: server ? `${SERVER_NAMES[server.kind]} at ${step.url} has no chat model.` : `Nothing at ${step.url} answered like a model server.` });
    });
    return () => {
      live = false;
    };
  }, [step, local]);

  useEffect(() => {
    if (step.name !== 'starting' || !local.llamaServer) return;
    const binary = local.llamaServer;
    const model = step.model;
    let stop: (() => void) | undefined;
    let live = true;
    let serving = false;
    void local
      .start(binary, model.path, model.name)
      .then(async (started) => {
        stop = started.stop;
        if (!live) return started.stop();
        await started.ready;
        if (!live) return;
        serving = true;
        save({ kind: 'local', server: 'llama-server', url: started.url, model: model.name, file: model.path });
        setStep({ name: 'ready', brain: services.localBrain('llama-server', started.url, model.name, started.apiKey), server: 'llama-server', started: true, loadsLater: false });
      })
      .catch((error: unknown) => {
        if (live) setStep({ name: 'failed', model, error: error instanceof StartError ? error : new StartError(String(error), []) });
      });
    return () => {
      live = false;
      // Leaving this screen before the model is ready stops the server; once ready, it serves the chat.
      if (!serving) stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  useInput(
    (_input, key) => {
      if (step.name === 'ready' && key.return) onDone(step.brain);
      if (step.name === 'starting' && key.escape) setStep({ name: 'looking' });
    },
    { isActive: step.name === 'ready' || step.name === 'starting' },
  );

  const pick = (p: Pick) => {
    switch (p.type) {
      case 'server':
        save({ kind: 'local', server: p.server.kind, url: p.server.url, model: p.model.id });
        return setStep({ name: 'ready', brain: services.localBrain(p.server.kind, p.server.url, p.model.id), server: SERVER_NAMES[p.server.kind], started: false, loadsLater: !p.model.loaded });
      case 'disk':
        return setStep({ name: 'starting', model: p.model });
      case 'address':
        setAddress('');
        return setStep({ name: 'address' });
      case 'again':
        return setStep({ name: 'looking' });
      case 'back':
        return onBack();
    }
  };

  switch (step.name) {
    case 'looking':
      return <Text>Looking for local models…</Text>;
    case 'checking-address':
      return <Text>{`Asking ${printable(step.url)}…`}</Text>;
    case 'found': {
      const running: Option<Pick>[] = step.servers.flatMap((server) =>
        server.models.map((model) => ({
          value: { type: 'server' as const, server, model },
          label: printable(model.name),
          detail: `${SERVER_NAMES[server.kind]}${model.loaded ? ' · loaded' : ''}`,
        })),
      );
      // A server that is running already serves its own models from disk.
      const served = new Set(step.servers.map((s) => s.kind));
      const disk = step.disk.filter((m) => !(m.source === 'Ollama' && served.has('ollama')) && !(m.source === 'LM Studio' && served.has('lmstudio')));
      const onDisk: Option<Pick>[] = disk.map((model) => ({
        value: { type: 'disk' as const, model },
        label: printable(model.name),
        detail: `${model.source} · ${gb(model.bytes)}${local.llamaServer ? '' : ' · needs llama-server'}`,
        disabled: !local.llamaServer,
      }));
      const more: Option<Pick>[] = [
        { value: { type: 'address' }, label: 'Enter a server address' },
        { value: { type: 'again' }, label: 'Look again' },
        { value: { type: 'back' }, label: 'Back' },
      ];
      if (!running.length && !onDisk.length) return <NoneFound servers={step.servers} options={more} onPick={pick} onBack={onBack} />;
      return (
        <Box flexDirection="column">
          <Text>Which model?</Text>
          <Text dimColor>{`This Mac has ${gb(local.totalMemory)} of memory. A model on disk starts in llama-server.`}</Text>
          <Text> </Text>
          <Select options={[...running, ...onDisk, ...more]} onSelect={pick} onCancel={onBack} />
        </Box>
      );
    }
    case 'address':
      return (
        <Box flexDirection="column">
          <Text>Address of a server that speaks the OpenAI API, such as localhost:8081</Text>
          <Text> </Text>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <TextInput
              value={address}
              onChange={setAddress}
              onSubmit={(value) => {
                const url = parseAddress(value);
                setStep(url ? { name: 'checking-address', url } : { name: 'address', error: 'That is not an http or https address.' });
              }}
              onCancel={() => setStep({ name: 'looking' })}
            />
          </Box>
          {step.error && (
            <>
              <Text>
                <Text color={ERROR}>✗ </Text>
                {printable(step.error)}
              </Text>
              <Text dimColor>{'  Type the address the server listens on, such as http://127.0.0.1:8080'}</Text>
            </>
          )}
          <Text dimColor>enter to connect · esc to go back</Text>
        </Box>
      );
    case 'starting':
      return (
        <Box flexDirection="column">
          <Text>{`Starting llama-server with ${printable(step.model.name)}${step.model.bytes ? ` (${gb(step.model.bytes)})` : ''}…`}</Text>
          {local.llamaServer && <Text dimColor>{printable(local.llamaServer)}</Text>}
          <Text dimColor>Large models take a minute to load · esc to stop</Text>
          {!local.llamaServer && (
            <>
              <Text>
                <Text color={ERROR}>✗ </Text>
                llama-server is not installed.
              </Text>
              <Text dimColor>{'  Install it with brew install llama.cpp, then try again.'}</Text>
            </>
          )}
        </Box>
      );
    case 'ready':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={SUCCESS}>✓ </Text>
            {`Connected to ${step.server} · ${printable(step.brain.model.startsWith('/') ? step.brain.model.split('/').at(-1)!.replace(/\.gguf$/i, '') : step.brain.model)}`}
          </Text>
          {step.started && <Text dimColor>Trimates started llama-server and stops it when you quit.</Text>}
          {step.loadsLater && <Text dimColor>The model loads with your first message.</Text>}
          <Text> </Text>
          <Text dimColor>enter to start</Text>
        </Box>
      );
    case 'failed':
      return (
        <Box flexDirection="column">
          <Text>
            <Text color={ERROR}>✗ </Text>
            {`llama-server stopped before ${printable(step.model.name)} was ready.`}
          </Text>
          {step.error.reason.map((line, i) => (
            <Text key={i} dimColor wrap="truncate-end">
              {printable(line)}
            </Text>
          ))}
          <Text>
            {step.error.outOfMemory
              ? `The model needs more memory than is free; this Mac has ${gb(local.totalMemory)}. Try a smaller file, such as a lower quantization, or close other apps.`
              : 'The lines above are the last that llama-server printed.'}
          </Text>
          <Text> </Text>
          <Select
            options={[
              { value: 'again' as const, label: 'Choose another model' },
              { value: 'back' as const, label: 'Back' },
            ]}
            onSelect={(v) => (v === 'again' ? setStep({ name: 'looking' }) : onBack())}
            onCancel={onBack}
          />
        </Box>
      );
  }
}

function NoneFound({ servers, options, onPick, onBack }: { servers: FoundServer[]; options: Option<Pick>[]; onPick: (p: Pick) => void; onBack: () => void }) {
  return (
    <Box flexDirection="column">
      <Text>No local model found.</Text>
      {servers.map((s) => (
        <Text key={s.url} dimColor>{`${SERVER_NAMES[s.kind]} is running at ${s.url} but has no chat model.`}</Text>
      ))}
      <Paragraph dim text="Start llama-server, LM Studio or Ollama with a model, or enter the address of a server on another port." />
      <Text> </Text>
      <Select options={options} onSelect={onPick} onCancel={onBack} />
    </Box>
  );
}
