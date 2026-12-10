import { CreateSecretKeyModal } from './CreateSecretKeyModal';
import type { CreateSecretKeyModalProps } from './CreateSecretKeyModal';

export function LightCreateKeyModal(props: Omit<CreateSecretKeyModalProps, 'appearance'>) {
  return <CreateSecretKeyModal {...props} appearance="light" />;
}
