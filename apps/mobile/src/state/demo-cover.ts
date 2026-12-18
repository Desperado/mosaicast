export function demoCover(title: string): number {
  if (title === 'The blue hour') return require('../../assets/dusk.jpg');
  if (title === 'Light through the window') return require('../../assets/coast.jpg');
  return require('../../assets/tide.jpg');
}
