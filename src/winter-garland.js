// Ten coordinated, shared garland silhouettes. Coordinates use the 1440×54 header viewBox.
export const WINTER_GARLAND_SHAPES = [
  {
    name: 'Плавная',
    path: 'M0 8 C190 8 260 23 420 23 S650 9 790 9 S1050 24 1190 24 S1350 8 1440 8',
    lightY: [8, 16, 22, 16, 10, 13, 21, 20, 10]
  },
  {
    name: 'Почти ровная',
    path: 'M0 9 C220 9 340 15 520 16 S900 18 1080 15 S1290 9 1440 9',
    lightY: [9, 12, 16, 17, 17, 17, 15, 12, 9]
  },
  {
    name: 'Широкая дуга',
    path: 'M0 5 C220 5 390 30 720 31 C1050 32 1220 5 1440 5',
    lightY: [5, 10, 17, 25, 31, 25, 17, 10, 5]
  },
  {
    name: 'Глубокая дуга',
    path: 'M0 2 C220 2 400 37 720 38 C1040 39 1220 2 1440 2',
    lightY: [2, 8, 18, 29, 38, 29, 18, 8, 2]
  },
  {
    name: 'Высокий центр',
    path: 'M0 29 C220 29 400 7 720 6 C1040 5 1220 29 1440 29',
    lightY: [29, 22, 14, 8, 6, 8, 14, 22, 29]
  },
  {
    name: 'Смещение влево',
    path: 'M0 6 C180 6 300 34 520 34 C760 34 850 12 1050 8 C1210 5 1320 13 1440 16',
    lightY: [6, 14, 28, 34, 28, 19, 9, 9, 16]
  },
  {
    name: 'Смещение вправо',
    path: 'M0 16 C120 13 230 5 390 8 C590 12 680 34 920 34 C1140 34 1260 6 1440 6',
    lightY: [16, 9, 9, 19, 28, 34, 28, 14, 6]
  },
  {
    name: 'Волна',
    path: 'M0 8 C130 8 170 25 290 25 C410 25 430 7 550 7 C670 7 700 27 820 27 C940 27 960 8 1080 8 C1200 8 1320 22 1440 14',
    lightY: [8, 19, 25, 15, 7, 14, 27, 21, 14]
  },
  {
    name: 'Двойная волна',
    path: 'M0 12 C140 12 170 30 300 30 C430 30 470 6 600 6 C730 6 770 29 900 29 C1030 29 1070 9 1200 9 C1330 9 1370 20 1440 20',
    lightY: [12, 24, 30, 17, 6, 17, 29, 14, 20]
  },
  {
    name: 'Асимметричная',
    path: 'M0 20 C180 20 260 5 430 7 C600 9 650 37 850 37 C1050 37 1120 6 1280 7 C1360 7 1400 12 1440 12',
    lightY: [20, 12, 6, 8, 21, 37, 28, 8, 12]
  }
];

export const DEFAULT_WINTER_GARLAND_VARIANT = 1;

export function getWinterGarlandShape(variant) {
  const index = Number.isInteger(variant) && variant >= 1 && variant <= WINTER_GARLAND_SHAPES.length
    ? variant - 1
    : DEFAULT_WINTER_GARLAND_VARIANT - 1;
  return WINTER_GARLAND_SHAPES[index];
}
