export const projects = [
  { name: 'ウェブサイト改修', team: 'デザイン', initials: 'MK', progress: 78, due: '1月15日' },
  {
    name: 'オンボーディング改善',
    team: 'プロダクト',
    initials: 'ST',
    progress: 45,
    due: '1月22日',
  },
  { name: 'ヘルプセンター公開', team: 'コンテンツ', initials: 'AY', progress: 100, due: '1月10日' },
  { name: '春のキャンペーン', team: 'マーケティング', initials: 'RN', progress: 24, due: '2月3日' },
];

export const filters = ['すべて', '進行中', '完了'];

export function visibleProjects(query, filter) {
  return projects.filter((project) => {
    const status = project.progress === 100 ? '完了' : '進行中';
    return project.name.includes(query) && (filter === 'すべて' || filter === status);
  });
}
