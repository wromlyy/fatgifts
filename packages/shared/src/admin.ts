/** Матрица прав админ-панели. Используется сервером (guard) и SPA (скрытие разделов). */
export const PERMISSIONS = [
  'dashboard.view',
  'users.view',
  'users.edit',
  'users.ban',
  'users.balance',
  'prizes.edit',
  'wheel.edit',
  'nft.edit',
  'withdrawals.view',
  'withdrawals.manage',
  'referrals.view',
  'payments.view',
  'packages.edit',
  'channels.edit',
  'broadcasts.manage',
  'tasks.edit',
  'campaigns.edit',
  'content.edit',
  'settings.edit',
  'logs.view',
  'gift.view',
  'gift.manage',
  'support.manage',
  'system.manage',
  'risk.manage',
  'admins.manage',
  'giveaways.manage',
  'export',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<'OWNER' | 'ADMIN' | 'MODERATOR' | 'ANALYST', readonly Permission[]> = {
  OWNER: PERMISSIONS,
  ADMIN: PERMISSIONS.filter((p) => p !== 'admins.manage'),
  MODERATOR: ['dashboard.view', 'users.view', 'users.ban', 'withdrawals.view', 'withdrawals.manage', 'referrals.view', 'support.manage', 'risk.manage', 'logs.view', 'gift.view'],
  ANALYST: ['dashboard.view', 'users.view', 'withdrawals.view', 'referrals.view', 'payments.view', 'logs.view', 'gift.view', 'export'],
};

export function can(role: string, perm: Permission): boolean {
  return (ROLE_PERMISSIONS as Record<string, readonly Permission[]>)[role]?.includes(perm) ?? false;
}

/** Группы меню админки (порядок — как в боковой панели). */
export const ADMIN_GROUPS = ['Главное', 'Игра', 'Игроки', 'Деньги', 'Рост', 'Система'] as const;
export type AdminGroup = (typeof ADMIN_GROUPS)[number];

/** Разделы админки → право на просмотр и группа меню. */
export const ADMIN_SECTIONS: { id: string; title: string; perm: Permission; group: AdminGroup; icon: string; keywords?: string }[] = [
  { id: 'dashboard', title: 'Обзор', perm: 'dashboard.view', group: 'Главное', icon: 'grid', keywords: 'дашборд статистика' },
  { id: 'giveaways', title: 'Розыгрыши', perm: 'giveaways.manage', group: 'Главное', icon: 'trophy', keywords: 'конкурс раздача' },
  { id: 'wheel', title: 'Колесо и шансы', perm: 'wheel.edit', group: 'Игра', icon: 'wheel', keywords: 'сектора вероятность' },
  { id: 'road', title: 'Дорога', perm: 'settings.edit', group: 'Игра', icon: 'flame', keywords: 'игра машина шанс прыжок сложность множитель' },
  { id: 'upgrade', title: 'Апгрейд', perm: 'settings.edit', group: 'Игра', icon: 'plane', keywords: 'игра апгрейдер подарки ставка шанс комиссия' },
  { id: 'mines', title: 'Мины', perm: 'settings.edit', group: 'Игра', icon: 'grid', keywords: 'игра мины сапер кепки ставка шанс rtp ртп' },
  { id: 'guard', title: 'Защита игр', perm: 'settings.edit', group: 'Игра', icon: 'shield', keywords: 'бан запрет игрок лимит выигрыш друг айди юзернейм' },
  { id: 'prizes', title: 'Призы', perm: 'prizes.edit', group: 'Игра', icon: 'gift', keywords: 'подарки каталог коллекции кепки' },
  { id: 'nft', title: 'Редкие призы', perm: 'nft.edit', group: 'Игра', icon: 'gem', keywords: 'nft ультра' },
  { id: 'tasks', title: 'Задания и промокоды', perm: 'tasks.edit', group: 'Игра', icon: 'tasks', keywords: 'промо бонус' },
  { id: 'campaigns', title: 'Акции', perm: 'campaigns.edit', group: 'Игра', icon: 'flame', keywords: 'события баннер' },
  { id: 'users', title: 'Пользователи', perm: 'users.view', group: 'Игроки', icon: 'users', keywords: 'игроки баланс бан начислить' },
  { id: 'referrals', title: 'Рефералы', perm: 'referrals.view', group: 'Игроки', icon: 'link', keywords: 'друзья приглашения' },
  { id: 'risk', title: 'Капча и антифарм', perm: 'risk.manage', group: 'Игроки', icon: 'shield', keywords: 'боты мультиаккаунты' },
  { id: 'ip', title: 'Входы и IP', perm: 'risk.manage', group: 'Игроки', icon: 'server', keywords: 'ip айпи мультиаккаунты входы бан' },
  { id: 'support', title: 'Поддержка', perm: 'support.manage', group: 'Игроки', icon: 'chat', keywords: 'обращения тикеты' },
  { id: 'payments', title: 'Платежи и Stars', perm: 'payments.view', group: 'Деньги', icon: 'wallet', keywords: 'оплата пакеты' },
  { id: 'withdrawals', title: 'Выводы', perm: 'withdrawals.view', group: 'Деньги', icon: 'send', keywords: 'заявки отправка подарков' },
  { id: 'giftshop', title: 'Подарки за звёзды', perm: 'withdrawals.manage', group: 'Деньги', icon: 'shopping', keywords: 'магазин покупка подарков звёзды' },
  { id: 'broadcasts', title: 'Рассылки', perm: 'broadcasts.manage', group: 'Рост', icon: 'bell', keywords: 'сообщения пуш' },
  { id: 'channels', title: 'Обязательные подписки', perm: 'channels.edit', group: 'Рост', icon: 'megaphone', keywords: 'каналы оп' },
  { id: 'content', title: 'Оформление и тексты', perm: 'content.edit', group: 'Система', icon: 'palette', keywords: 'цвета тексты правила приветствие баннер' },
  { id: 'gift', title: 'Подарочный аккаунт', perm: 'gift.view', group: 'Система', icon: 'plane', keywords: 'юзербот сессия' },
  { id: 'settings', title: 'Настройки', perm: 'settings.edit', group: 'Система', icon: 'settings', keywords: 'экономика лимиты' },
  { id: 'logs', title: 'Журнал и безопасность', perm: 'logs.view', group: 'Система', icon: 'list', keywords: 'логи аудит' },
  { id: 'system', title: 'Система и админы', perm: 'system.manage', group: 'Система', icon: 'server', keywords: 'бэкап белый список администраторы' },
];
