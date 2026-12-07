/* =========================================================
   隧道施工安全管理平台 · 演示数据
   字段结构参照平台真实接口（/largeScreen/*）返回体
   ========================================================= */
window.MOCK = {
  projectName: "渝宿隧道",

  /* 项目概况：statisticsMultipleItemCount */
  kpi: { tunnel: 40, person: 3855, car: 35, device: 46 },

  /* 人员考勤：personnelAttendance */
  attendance: {
    today: 228,
    should: 356,
    inTunnel: 86,
    month: 1284,
    week: [
      { label: "10-15", value: 196 },
      { label: "10-16", value: 214 },
      { label: "10-17", value: 208 },
      { label: "10-18", value: 176 },
      { label: "10-19", value: 231 },
      { label: "10-20", value: 246 },
      { label: "10-21", value: 228 }
    ]
  },

  /* 车辆考勤：carAttendance */
  car: {
    today: 132,
    onSite: 11,
    avgStay: 2.6,
    abnormal: 1,
    week: [
      { label: "10-15", value: 118 },
      { label: "10-16", value: 126 },
      { label: "10-17", value: 109 },
      { label: "10-18", value: 96 },
      { label: "10-19", value: 141 },
      { label: "10-20", value: 137 },
      { label: "10-21", value: 132 }
    ]
  },

  /* 环境监测：gasData（阈值参照隧道施工通风规范） */
  gas: [
    { key: "O2", name: "氧气", value: 20.9, unit: "%", max: 25, low: 19.5, high: 23, amp: 0.25, warn: "低于 19.5% 报警" },
    { key: "CO", name: "一氧化碳", value: 8, unit: "ppm", max: 40, high: 24, amp: 2.2, warn: "超过 24ppm 报警" },
    { key: "EX", name: "可燃气", value: 0.3, unit: "%", max: 1, high: 0.5, amp: 0.05, warn: "超过 0.5% 报警" },
    { key: "H2S", name: "硫化氢", value: 0.8, unit: "ppm", max: 12, high: 10, amp: 0.22, warn: "超过 10ppm 报警" },
    { key: "NO2", name: "二氧化氮", value: 0.6, unit: "ppm", max: 4, high: 2.5, amp: 0.14, warn: "超过 2.5ppm 报警" },
    { key: "CO2", name: "二氧化碳", value: 420, unit: "ppm", max: 1200, high: 1000, amp: 22, warn: "超过 1000ppm 报警" }
  ],

  /* 预警统计：warningStatistics */
  warnWeek: {
    labels: ["10-15", "10-16", "10-17", "10-18", "10-19", "10-20", "10-21"],
    series: [
      { name: "人员预警", color: "#ff4d5e", data: [4, 6, 3, 2, 7, 9, 20] },
      { name: "步距预警", color: "#ffc845", data: [1, 2, 1, 0, 2, 3, 12] },
      { name: "环境预警", color: "#2ee08a", data: [0, 1, 0, 0, 1, 0, 0] }
    ]
  },
  warnToday: { person: 20, step: 12, env: 0, gas: 0 },

  /* 洞内人员工种分布 */
  roles: [
    { name: "开挖工", n: 26, color: "#38e1ff" },
    { name: "支护工", n: 22, color: "#2f8dff" },
    { name: "衬砌工", n: 18, color: "#9b7bff" },
    { name: "仰拱运输", n: 12, color: "#2ee08a" },
    { name: "管理监理", n: 8, color: "#ffc845" }
  ],

  /* 底部实时预警 */
  warnings: [
    { t: "16:18:02", type: "人员预警", lv: "一级", color: "#ff4d5e", txt: "左洞掌子面 3 名作业人员未佩戴安全帽进入警戒区" },
    { t: "16:15:47", type: "步距预警", lv: "二级", color: "#ffc845", txt: "右洞上台阶至下台阶步距 12 m，已达规范上限" },
    { t: "16:11:20", type: "人员预警", lv: "三级", color: "#ffc845", txt: "左洞 K12+520 处人员滞留超过 30 分钟，请核实" },
    { t: "16:05:33", type: "车辆预警", lv: "三级", color: "#ff9a5a", txt: "进口门禁赣 A·8F273 未冲洗出场，通知现场处理" },
    { t: "15:58:11", type: "环境预警", lv: "二级", color: "#ffc845", txt: "右洞回风段粉尘浓度 4.2 mg/m³ 接近限值" },
    { t: "15:47:05", type: "步距预警", lv: "二级", color: "#ffc845", txt: "左洞下台阶至仰拱步距 46 m，超限 6 m" }
  ]
};
