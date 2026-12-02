// Git helpers: "branch" is a name these functions bind themselves.
export async function checkout(payload: { path: string; branch: string; create?: boolean }) {
  const { path: dir, branch, create } = payload;
  if (!branch?.trim()) return { error: 'a branch name is required', dir };
  return { args: create === true ? ['checkout', '-b', branch.trim()] : ['checkout', branch.trim()], dir };
}

export const shortName = ({ branch }: { branch: string }) => branch.replace(/^refs\/heads\//, '');

export function upstream(refs: string[]) {
  const [branch, ...rest] = refs;
  return { remote: branch.split('/')[0], others: rest.length };
}
