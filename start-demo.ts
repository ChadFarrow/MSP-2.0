// Only on the branch start-preview, which never merges: /start with every step open, and nothing is ever sent.
const swap = (code: string, pairs: [string, string][]) => pairs.reduce((all, [from, to]) => {
  if (all.split(from).length !== 2) throw new Error(`start demo: not found once: ${from}`);
  return all.replace(from, to);
}, code);

export const startDemo = {
  name: 'start-demo',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (id.endsWith('/src/pages/StartPage.tsx')) {
      return swap(code, [
        ['const furthest = furthestStep(draft);\n  return', "const furthest: StartStep = 'online';\n  return"],
        ['  const furthest = furthestStep(draft);\n  const number', "  const furthest: StartStep = 'online';\n  const number"],
        ['if (problems.length === 0) return true;', 'return true;'],
        ['>Your first release</span>', '>Your first release (Demo)</span>']
      ]);
    }
    if (id.endsWith('/src/utils/startFeedCheck.ts')) {
      return `export const checkFile = async () => ({ state: 'ok' });\nexport const tellApps = async () => ({ state: 'told', sure: true });\n`;
    }
  }
};
