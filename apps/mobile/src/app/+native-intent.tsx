import { redirectWidget } from '../state/widget-actions';
import { redirectPairingLink } from '../state/pairing-link';

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return redirectWidget(path) ?? redirectPairingLink(path);
}
