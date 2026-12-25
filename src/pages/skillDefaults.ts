import type { AppLocale } from '../i18n/appLocale';

export const DEFAULT_SCORE = 5;

const DEFAULT_SEGMENT_NAMES = [
  'Здоровье',
  'Работа',
  'Личная жизнь',
  'Финансы',
  'Творчество',
  'Личностный рост',
  'Отдых',
  'Друзья, окружение'
];

const DEFAULT_SEGMENT_NAMES_EN = [
  'Health',
  'Work',
  'Personal life',
  'Finance',
  'Creativity',
  'Personal growth',
  'Rest',
  'Friends, community'
];

const DEFAULT_CHARACTERISTICS = [
  { name: 'Выносливость', value: 7 },
  { name: 'Сила', value: 6 },
  { name: 'Ловкость', value: 5 },
  { name: 'Интеллект', value: 7 },
  { name: 'Харизма', value: 6 },
  { name: 'Воля', value: 6 },
  { name: 'Концентрация', value: 6 },
  { name: 'Гибкость', value: 5 }
];

const DEFAULT_CHARACTERISTICS_EN = [
  { name: 'Endurance', value: 7 },
  { name: 'Strength', value: 6 },
  { name: 'Agility', value: 5 },
  { name: 'Intelligence', value: 7 },
  { name: 'Charisma', value: 6 },
  { name: 'Willpower', value: 6 },
  { name: 'Focus', value: 6 },
  { name: 'Flexibility', value: 5 }
];

const DEFAULT_LIFE_SKILLS = [
  { name: 'Готовка', value: 68 },
  { name: 'Вождение', value: 54 },
  { name: 'Excel', value: 72 },
  { name: 'Photoshop', value: 42 },
  { name: 'Коммуникация', value: 66 },
  { name: 'Планирование', value: 61 },
  { name: 'Финансовая грамотность', value: 58 },
  { name: 'Первая помощь', value: 37 },
  { name: 'Публичные выступления', value: 40 },
  { name: 'Домашний ремонт', value: 45 }
];

const DEFAULT_LIFE_SKILLS_EN = [
  { name: 'Cooking', value: 68 },
  { name: 'Driving', value: 54 },
  { name: 'Excel', value: 72 },
  { name: 'Photoshop', value: 42 },
  { name: 'Communication', value: 66 },
  { name: 'Planning', value: 61 },
  { name: 'Financial literacy', value: 58 },
  { name: 'First aid', value: 37 },
  { name: 'Public speaking', value: 40 },
  { name: 'Home repair', value: 45 }
];

// Two tabs may open before any record exists. Their initial profiles must compare equally.
export const buildDefaultSegments = (locale: AppLocale = 'ru') =>
  (locale === 'en' ? DEFAULT_SEGMENT_NAMES_EN : DEFAULT_SEGMENT_NAMES).map((name, index) => ({
    id: `default-segment-${index}`,
    name,
    score: DEFAULT_SCORE
  }));

export const buildDefaultCharacteristics = (locale: AppLocale = 'ru') =>
  (locale === 'en' ? DEFAULT_CHARACTERISTICS_EN : DEFAULT_CHARACTERISTICS).map((stat, index) => ({
    id: `default-characteristic-${index}`,
    name: stat.name,
    value: stat.value
  }));

export const buildDefaultSkills = (locale: AppLocale = 'ru') =>
  (locale === 'en' ? DEFAULT_LIFE_SKILLS_EN : DEFAULT_LIFE_SKILLS).map((skill, index) => ({
    id: `default-skill-${index}`,
    name: skill.name,
    value: skill.value
  }));
