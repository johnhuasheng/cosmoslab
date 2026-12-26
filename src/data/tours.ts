import { SOL_ID as ID } from './solarSystem'

/** 一站。exp/galaxy 变化时换场景；k 为目标半径倍数，dist 为米；sec 为自动停留时间，缺省按字数估算 */
export interface TourStep {
  title: string; text: string
  exp?: string; params?: Record<string, number>; galaxy?: string
  focus?: number; k?: number; dist?: number; yaw?: number; pitch?: number; dual?: number
  rate?: number; fly?: number; sec?: number
}
export interface Tour { id: string; title: string; blurb: string; steps: TourStep[] }

const DAY = 86400, AU = 1.496e11, LY = 9.4607e15
const S = { exp: 'solar' } as const

export const TOURS: Tour[] = [
  { id: 'solar', title: '太阳系巡游', blurb: '从太阳飞到海王星，认识你的星球邻居', steps: [
    { ...S, title: '今天的太阳系', focus: ID.sun, dist: 3.6 * AU, pitch: 0.5, yaw: -1.2, rate: DAY, text: '这是此刻的太阳系。每颗行星都在今天真实的位置上，之后的运动全部由引力实时计算，没有预先录制的动画。' },
    { ...S, title: '太阳', focus: ID.sun, k: 3.4, pitch: 0.12, rate: 3600, text: '它占太阳系总质量的 99.86%。表面米粒状的纹理是翻滚的热气流，暗斑是磁场压住热量的地方，比周围低一千多度。' },
    { ...S, title: '地球与月球', focus: ID.earth, k: 3.6, pitch: 0.18, rate: 600, text: '蓝色的薄边是大气散射的阳光，厚度只有地球半径的百分之一左右。夜晚的一侧能看到城市灯光。' },
    { ...S, title: '火星', focus: ID.mars, k: 3.4, pitch: 0.15, rate: 600, text: '红色来自氧化铁尘土。它的大气不到地球的百分之一，却仍然会刮起覆盖全球的沙尘暴。' },
    { ...S, title: '木星', focus: ID.jupiter, k: 4.2, pitch: 0.1, rate: 1200, text: '最大的行星，装得下一千三百多个地球。大红斑是一场至少持续了一百多年的风暴。有时还能看到卫星投在云层上的小黑影。' },
    { ...S, title: '土星', focus: ID.saturn, k: 5.6, pitch: 0.32, rate: 1200, text: '光环横跨二十多万公里，厚度却大多只有几十米，由无数冰块组成。靠近环面时，你会看到一块块碎冰。' },
    { ...S, title: '海王星', focus: ID.neptune, k: 3.8, pitch: 0.15, rate: 1200, text: '最远的行星，阳光要走四个多小时才能到这里。它的风速是太阳系最快的，最高约每小时两千公里。' },
    { ...S, title: '回望', focus: ID.sun, dist: 95 * AU, pitch: 0.75, yaw: -0.9, rate: 60 * DAY, fly: 5, text: '从这里回头看，内行星全都挤在太阳旁边。现在你可以拖动画面、点选任意天体，或者打开“场景”开始做实验。' },
  ] },
  { id: 'gravity', title: '引力实验课', blurb: '改变一个条件，看宇宙怎样回应', steps: [
    { exp: 'fast', title: '如果地球快 50%', text: '圆轨道的逃逸速度是公转速度的 1.414 倍。现在地球是 1.5 倍，它将沿双曲线离开太阳，再也不会回来。', sec: 16 },
    { exp: 'sunbh', title: '如果太阳变成黑洞', text: '质量不变，引力就不变。行星照常公转，只是天黑了。黑洞并不会把远处的一切吸进去。', sec: 15 },
    { exp: 'threebody', title: '三体问题', text: '三颗质量相同的恒星沿着同一条“8”字互相追逐。这是极少数能稳定重复的三体轨道，初始条件稍有偏差就会失控。', sec: 16 },
    { exp: 'sling', title: '引力弹弓', text: '探测器从行星身后掠过，借走一点点公转动量来加速。旅行者号就是这样飞出太阳系的。', sec: 18 },
    { exp: 'lagrange', title: '拉格朗日点', text: '太阳和行星的引力与公转在这些位置恰好配合，小天体可以长期停留。木星的特洛伊小行星就聚在这样的地方。', sec: 16 },
  ] },
  { id: 'birth', title: '毁灭与新生', blurb: '撞击、撕裂、成环，以及恒星诞生', steps: [
    { exp: 'impact', title: '撞击', text: '一颗接近火星大小的天体正撞向地球，月球可能就诞生于这样的碰撞。临近接触时，时间会自动放慢。抛起的碎屑仍受引力支配，大部分会落回地面。', sec: 20 },
    { exp: 'rings', title: '洛希极限', text: '虚线圆是洛希极限。冰卫星一旦越过它，行星的潮汐力就会超过卫星自身的引力，把它撕碎。', sec: 18 },
    { exp: 'rings', title: '一圈新的光环', focus: 2, k: 6, pitch: 0.55, rate: 14400, text: '内侧的碎屑跑得快，外侧的跑得慢，于是越拉越长，首尾相接。互相碰撞又让它变薄。这就是一圈新的行星环。', sec: 24 },
    { exp: 'nebula', title: '恒星育婴室', text: '新的恒星从气体和尘埃中诞生。中心几颗大质量恒星吹出空腔，照亮了整片星云。', sec: 16 },
    { exp: 'nebula', title: '飞进星云', focus: 1, dist: 3.9 * LY, yaw: 1.1, pitch: 0.12, fly: 9, text: '尘柱迎着星光的一面被点亮，背后拖着长长的影子。继续靠近，你会从敞开的一侧飞进空腔。', sec: 20 },
  ] },
  { id: 'deep', title: '走向深空', blurb: '黑洞、引力波与星系', steps: [
    { exp: 'gargantua', title: '黑洞', text: '中间的暗影里没有光能逃出来。上方那道亮弧，其实是黑洞背后的吸积盘，光线被引力弯折后绕到了你眼前。', sec: 18 },
    { exp: 'gargantua', title: '俯视吸积盘', focus: 1, k: 7, pitch: 0.95, yaw: -0.6, fly: 6, text: '换到上方，盘恢复成完整的圆。暗影边缘的细亮圈是绕行黑洞后才逃出来的光。', sec: 16 },
    { exp: 'twobh', title: '两个黑洞', text: '互相绕转的黑洞不断以引力波的形式失去能量，轨道越来越小，最后合并。2015 年人类第一次探测到了这样的信号。', sec: 18 },
    { galaxy: 'spiral', title: '旋涡星系', text: '数十万个光点代表上千亿颗恒星。旋臂不是固定的结构，而是恒星和气体经过时变得拥挤的区域，像公路上的堵车。', sec: 18 },
    { galaxy: 'collision', title: '星系相遇', text: '两个星系正在靠近。恒星之间极其空旷，几乎不会相撞，但引力会把星系拉出长尾。银河系与仙女座星系将来也可能这样相遇。', sec: 24 },
  ] },
]
export const stepSec = (s: TourStep) => s.sec ?? Math.max(11, 5 + s.text.length / 6.5)
