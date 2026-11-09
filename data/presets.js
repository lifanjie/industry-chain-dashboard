/* ========== 板块预设定义（桌面看板 storage_dashboard.html 与移动端看板 mobile.html 共用） ==========
 * 每个预设：label 名称 / segOrder 板块顺序 / stocks 股票池（name/code/seg/note/def 默认自选）
 * 科创板(688/689)与北证(4xx/8xx/920)标的已按 board 字段标注，是否显示由「按用户隔离的交易权限」决定
 */
/* ========== 板块预设：存储产业链 / AI算力+软件 ========== */
const PRESETS = {
  storage: {
    label: "🧠 存储产业链",
    segOrder: ["设计/接口", "半导体设备", "半导体材料", "封测", "模组/系统", "分销"],
    stocks: [
      // —— 默认 27 只 ——
      {name:"兆易创新", code:"603986", seg:"设计/接口", note:"利基存储(NOR/DRAM/NAND)+MCU 量价齐升；与长鑫关联交易额度 57 亿", def:true},
      {name:"澜起科技", code:"688008", seg:"设计/接口", note:"DDR5 RCD 接口芯片全球龙头，AI 互联芯片放量", def:true},
      {name:"聚辰股份", code:"688123", seg:"设计/接口", note:"EEPROM+SPD 龙头；H1 净利 +156%", def:true},
      {name:"君正股份", code:"300223", seg:"设计/接口", note:"车规存储+计算芯片双轮驱动，拟 A+H", def:true},
      {name:"东芯股份", code:"688110", seg:"设计/接口", note:"中小容量存储设计，26Q1 单季新高、扭亏", def:true},
      {name:"瑞芯微", code:"603893", seg:"设计/接口", note:"eMMC/UFS 存储控制器+AIoT SoC，H1 净利 8.59 亿(+61.7%)", def:true},
      {name:"中颖电子", code:"300327", seg:"设计/接口", note:"MCU+EEPROM 利基存储设计，家电/锂电管理", def:true},
      {name:"北方华创", code:"002371", seg:"半导体设备", note:"平台型设备龙头(刻蚀/薄膜/清洗/炉管)，国产替代核心", def:true},
      {name:"中微公司", code:"688012", seg:"半导体设备", note:"刻蚀龙头，CCP/ICP 深度导入 NAND/DRAM 与先进制程", def:true},
      {name:"拓荆科技", code:"688072", seg:"半导体设备", note:"PECVD/ALD/混合键合，受益 3D NAND 堆叠与 HBM 封装", def:true},
      {name:"华海清科", code:"688120", seg:"半导体设备", note:"CMP 设备龙头，存储扩产直接受益", def:true},
      {name:"盛美上海", code:"688082", seg:"半导体设备", note:"清洗设备龙头+平台化扩张，H1 净利 +42% 修复", def:true},
      {name:"精智达", code:"688627", seg:"半导体设备", note:"存储测试设备(DRAM/NAND 测试机/探针台)稀缺标的", def:true},
      {name:"雅克科技", code:"002409", seg:"半导体材料", note:"前驱体龙头，HBM/存储扩产受益；绑定海力士/三星/长鑫/长存", def:true},
      {name:"沪硅产业", code:"688126", seg:"半导体材料", note:"大硅片龙头；2025 亏损 15 亿，扩产前置", def:true},
      {name:"鼎龙股份", code:"300054", seg:"半导体材料", note:"CMP 抛光垫/抛光液龙头，材料占比 57%", def:true},
      {name:"安集科技", code:"688019", seg:"半导体材料", note:"CMP 抛光液国产替代龙头，电镀液放量", def:true},
      {name:"江丰电子", code:"300666", seg:"半导体材料", note:"溅射靶材全球份额提升，靶材+零部件双轮", def:true},
      {name:"联瑞新材", code:"688300", seg:"半导体材料", note:"球形硅微粉，HBM 先进封装+高频覆铜板受益", def:true},
      {name:"太极实业", code:"600667", seg:"封测", note:"海太(海力士 DRAM 封测)+十一科技 EPC；净利率极低，不涉及 HBM", def:true},
      {name:"深科技", code:"000021", seg:"封测", note:"沛顿存储封测；HBM 尚处研发阶段", def:true},
      {name:"长电科技", code:"600584", seg:"封测", note:"先进封装龙头(2.5D/Chiplet/CPO)，H1 预增 63%~102%", def:true},
      {name:"通富微电", code:"002156", seg:"封测", note:"绑定 AMD+HBM 配套先进封装，H1 预增 288%~337%", def:true},
      {name:"华天科技", code:"002185", seg:"封测", note:"存储封测回暖+先进封装扩产，扭亏为盈", def:true},
      {name:"江波龙", code:"301308", seg:"模组/系统", note:"模组龙头，企业级 eSSD 放量，H1 净利破百亿", def:true},
      {name:"佰维存储", code:"688525", seg:"模组/系统", note:"eMMC/UFS 嵌入式存储+先进封测，H1 预增 3200%+", def:true},
      {name:"德明利", code:"001309", seg:"模组/系统", note:"全栈存储解决方案，Q1 营收 +502%", def:true},
      {name:"朗科科技", code:"300042", seg:"模组/系统", note:"体量最小的模组厂，H1 扭亏", def:true},
      {name:"香农芯创", code:"300475", seg:"分销", note:"SK 海力士分销代理(低毛利)+自研海普存储", def:true},
      // —— 扩充默认（主板+创业板） ——
      {name:"国科微", code:"300672", seg:"设计/接口", note:"固态存储主控+SSD，信创存储", def:true},
      {name:"晶盛机电", code:"300316", seg:"半导体设备", note:"硅片长晶/加工设备龙头（大硅片扩产）", def:true},
      {name:"上海新阳", code:"300236", seg:"半导体材料", note:"电镀液/清洗液/光刻胶，存储产线关键材料", def:true},
      {name:"晶方科技", code:"603005", seg:"封测", note:"晶圆级封装（CIS/存储相关封测）", def:true},
      {name:"协创数据", code:"300857", seg:"模组/系统", note:"存储模组+AI 服务器/AIPC 整机", def:true},
      // —— 备选池 ——
      {name:"普冉股份", code:"688766", seg:"设计/接口", note:"NOR Flash+EEPROM，利基存储涨价受益", def:false},
      {name:"恒烁股份", code:"688416", seg:"设计/接口", note:"NOR Flash 设计，存储涨价弹性", def:false},
      {name:"联芸科技", code:"688449", seg:"设计/接口", note:"SSD 主控芯片设计", def:false},
      {name:"*ST易录", code:"300212", seg:"模组/系统", note:"蓝光存储/数据湖，信创超级存储", def:false},
      {name:"先导基电", code:"600641", seg:"半导体设备", note:"离子注入设备+半导体材料平台；股性22.8[高弹性]（2025-11-12 起证券简称由「万业企业」变更为「先导基电」）", def:true},
      {name:"长川科技", code:"300604", seg:"半导体设备", note:"测试机/分选机，存储测试受益；股性16.8[高弹性]", def:true},
      {name:"华峰测控", code:"688200", seg:"半导体设备", note:"模拟测试机龙头，平台化扩张", def:false},
      {name:"至纯科技", code:"603690", seg:"半导体设备", note:"高纯工艺系统+清洗设备", def:false},
      {name:"南大光电", code:"300346", seg:"半导体材料", note:"前驱体+电子特气+光刻胶，国产替代", def:false},
      {name:"彤程新材", code:"603650", seg:"半导体材料", note:"半导体光刻胶国产替代", def:false},
      {name:"华特气体", code:"688268", seg:"半导体材料", note:"电子特气龙头", def:false},
      {name:"金宏气体", code:"688106", seg:"半导体材料", note:"工业+电子特气", def:false},
      {name:"神工股份", code:"688233", seg:"半导体材料", note:"硅零部件+硅材料，刻蚀机配套", def:false},
      {name:"华海诚科", code:"688535", seg:"半导体材料", note:"环氧塑封料，先进封装材料", def:false},
      {name:"飞凯材料", code:"300398", seg:"半导体材料", note:"紫外固化+半导体材料平台；股性15.1[高弹性]", def:true},
      {name:"深圳华强", code:"000062", seg:"分销", note:"电子元器件分销，存储代理", def:false},
      {name:"中电港", code:"001287", seg:"分销", note:"元器件分销，存储/算力分销", def:false},
      {name:"力源信息", code:"300184", seg:"分销", note:"元器件分销+自研存储", def:false},
      {name:"商络电子", code:"300975", seg:"分销", note:"元器件分销，存储涨价受益；股性18.4[高弹性]", def:true},
      {name:"同有科技", code:"300302", seg:"模组/系统", note:"存储系统/信创存储", def:false},
      // —— 扩充备选（主板+创业板） ——
      {name:"紫光国微", code:"002049", seg:"设计/接口", note:"特种存储/存储控制器+FPGA", def:false},
      {name:"赛腾股份", code:"603283", seg:"半导体设备", note:"半导体检测/量测设备", def:false},
      {name:"汉钟精机", code:"002158", seg:"半导体设备", note:"真空泵，半导体设备核心部件", def:false},
      {name:"江化微", code:"603078", seg:"半导体材料", note:"湿电子化学品（存储清洗/刻蚀液）", def:false},
      {name:"有研新材", code:"600206", seg:"半导体材料", note:"靶材/高纯金属材料；股性15[高弹性]", def:true},
      {name:"晶瑞电材", code:"300655", seg:"半导体材料", note:"光刻胶/湿电子化学品", def:false},
      {name:"苏州固锝", code:"002079", seg:"封测", note:"半导体封装/分立器件封测", def:false},
      {name:"润欣科技", code:"300493", seg:"分销", note:"元器件分销+存储方案", def:false}
    ]
  },
  ai: {
    label: "⚡ AI算力+AI应用",
    segOrder: ["AI芯片", "服务器/整机", "光模块/光通信", "PCB/网络/连接", "液冷/电源/IDC", "AI应用/云软件"],
    stocks: [
      // —— 默认 40 只（东方通已退市，不纳入） ——
      {name:"寒武纪", code:"688256", seg:"AI芯片", note:"国产AI训练/推理芯片核心（与昇腾并立），2025首度全年盈利；估值极高、客户集中", def:true},
      {name:"海光信息", code:"688041", seg:"AI芯片", note:"x86 CPU+DCU 双芯算力龙头，H1 营收 91 亿；供应链与高估值风险", def:true},
      {name:"龙芯中科", code:"688047", seg:"AI芯片", note:"龙架构信创 CPU，AI 推理拓展中；连续亏损", def:true},
      {name:"景嘉微", code:"300474", seg:"AI芯片", note:"国产 GPU(JM 系列)+边端 AI SoC；研发投入大、量产爬坡", def:true},
      {name:"工业富联", code:"601138", seg:"服务器/整机", note:"全球 AI 服务器+高速交换机代工龙头，H1 预增 93%~101%；高存货、毛利偏低", def:true},
      {name:"浪潮信息", code:"000977", seg:"服务器/整机", note:"国产 AI 服务器/超节点龙头，H1 预增 226%~288%；Q1 增利不增收", def:true},
      {name:"中科曙光", code:"603019", seg:"服务器/整机", note:"国产算力全栈（昇腾整机/液冷/智算中心）；研发费+52% 侵蚀利润", def:true},
      {name:"紫光股份", code:"000938", seg:"服务器/整机", note:"控股新华三，算力×联接（AI 服务器/交换机/800G）；H1 预增超八成", def:true},
      {name:"神州数码", code:"000034", seg:"服务器/整机", note:"IT 分销+昇腾整机/AI 算力集成，Q1 AI 收入+119%；增收不增利、现金流恶化", def:true},
      {name:"拓维信息", code:"002261", seg:"服务器/整机", note:"昇腾整机（兆瀚，A 股出货第二）+AI×鸿蒙；扣非仍亏", def:true},
      {name:"中际旭创", code:"300308", seg:"光模块/光通信", note:"全球光模块龙头，800G/1.6T 主力，绑定北美 AI 算力；禁令传闻扰动", def:true},
      {name:"新易盛", code:"300502", seg:"光模块/光通信", note:"800G/1.6T 放量、境外占比 96%；汇兑拖累利润", def:true},
      {name:"天孚通信", code:"300394", seg:"光模块/光通信", note:"光器件/光引擎平台，1.6T 光引擎量产、卡位 CPO；单一客户占比约六成", def:true},
      {name:"光迅科技", code:"002281", seg:"光模块/光通信", note:"央企光模块+光芯片，受益国产算力/昇腾链；存货激增", def:true},
      {name:"源杰科技", code:"688498", seg:"光模块/光通信", note:"光芯片(CW/EML)，H1 预增 1197%~1305%；千元股、数百倍 PE", def:true},
      {name:"沪电股份", code:"002463", seg:"PCB/网络/连接", note:"数据中心/高速交换机 PCB 龙头（英伟达+昇腾链），订单排到 2027", def:true},
      {name:"胜宏科技", code:"300476", seg:"PCB/网络/连接", note:"英伟达 AI 服务器 PCB 核心、A+H；5 月高点后大幅回调", def:true},
      {name:"生益科技", code:"600183", seg:"PCB/网络/连接", note:"覆铜板全球龙头，AI 高频高速 CCL 涨价，H1 净利+130%", def:true},
      {name:"深南电路", code:"002916", seg:"PCB/网络/连接", note:"PCB+FC-BGA 载板一体化，AI 服务器/高速板强劲；新厂爬坡", def:true},
      {name:"盛科通信", code:"688702", seg:"PCB/网络/连接", note:"国产以太网交换芯片龙头（超节点互联）；持续亏损", def:true},
      {name:"兆龙互连", code:"300913", seg:"PCB/网络/连接", note:"高速铜缆/铜连接（AI 数据中心互联）；体量小", def:true},
      {name:"英维克", code:"002837", seg:"液冷/电源/IDC", note:"AI 液冷/温控龙头（英伟达+昇腾链）；Q1 财务费用激增", def:true},
      {name:"高澜股份", code:"300499", seg:"液冷/电源/IDC", note:"液冷温控+储能热管理；存货激增", def:true},
      {name:"申菱环境", code:"301018", seg:"液冷/电源/IDC", note:"CDU 市占率领先，谷歌供应商，液冷订单+205%", def:true},
      // —— 2026-09 补入：液冷细分链（介质/部件/材料） ——
      {name:"巨化股份", code:"600160", seg:"液冷/电源/IDC", note:"电子级氟化液'巨芯'量产，浸没式液冷介质龙头", def:true},
      {name:"同飞股份", code:"300990", seg:"液冷/电源/IDC", note:"工业温控龙头，浸没式液冷出海", def:true},
      {name:"川环科技", code:"300547", seg:"液冷/电源/IDC", note:"液冷快接头+管路，英伟达供应链", def:true},
      {name:"中石科技", code:"300684", seg:"液冷/电源/IDC", note:"导热/散热材料，AI 服务器配套", def:true},
      {name:"科华数据", code:"002335", seg:"液冷/电源/IDC", note:"智算中心+UPS+海外储能；商誉高悬", def:true},
      {name:"润泽科技", code:"300442", seg:"液冷/电源/IDC", note:"AIDC 智算中心龙头（字节等租赁），2025 净利+182%；高估值", def:true},
      {name:"数据港", code:"603881", seg:"液冷/电源/IDC", note:"阿里链批发 IDC；受长协固价约束", def:true},
      {name:"光环新网", code:"300383", seg:"液冷/电源/IDC", note:"IDC+云（字节伙伴）；2025 商誉减值致亏损", def:true},
      {name:"科大讯飞", code:"002230", seg:"AI应用/云软件", note:"星火大模型+昇腾生态核心；应收大、依赖补助", def:true},
      {name:"同花顺", code:"300033", seg:"AI应用/云软件", note:"金融信息龙头，AI 赋能+交投活跃；AI 变现弹性大", def:true},
      {name:"恒生电子", code:"600570", seg:"AI应用/云软件", note:"金融 IT 龙头；利润高增近半靠投资收益", def:true},
      {name:"用友网络", code:"600588", seg:"AI应用/云软件", note:"国产 ERP 龙头，AI 合同 16.7 亿；连亏三年", def:true},
      {name:"优刻得", code:"688158", seg:"AI应用/云软件", note:"中立云+智算；Q1 扭亏，盈利持续性待验证", def:true},
      {name:"青云科技", code:"688316", seg:"AI应用/云软件", note:"AI 智算平台，Q1 新增 40+ 智算项目；体量小", def:true},
      {name:"万兴科技", code:"300624", seg:"AI应用/云软件", note:"AI 创意软件出海；盈利拐点未至", def:true},
      // —— 扩充默认（主板+创业板） ——
      {name:"瑞芯微", code:"603893", seg:"AI芯片", note:"AIoT SoC 龙头，端侧/机器人 AI 芯片", def:true},
      {name:"高新发展", code:"000628", seg:"服务器/整机", note:"华鲲振宇（昇腾整机，出货量头部）", def:true},
      {name:"烽火通信", code:"600498", seg:"服务器/整机", note:"央企，AI 服务器+光通信+智算", def:true},
      {name:"华工科技", code:"000988", seg:"光模块/光通信", note:"光模块（800G/1.6T 布局）+激光装备", def:true},
      {name:"锐捷网络", code:"301165", seg:"PCB/网络/连接", note:"数据中心交换机龙头（AI 网络）", def:true},
      {name:"沃尔核材", code:"002130", seg:"PCB/网络/连接", note:"高速通信线缆（224G，AI 铜连接）", def:true},
      {name:"网宿科技", code:"300017", seg:"液冷/电源/IDC", note:"CDN+边缘计算+算力服务龙头", def:true},
      {name:"欧陆通", code:"300870", seg:"液冷/电源/IDC", note:"服务器电源（AI 服务器电源）", def:true},
      {name:"奥飞数据", code:"300738", seg:"液冷/电源/IDC", note:"IDC+算力租赁", def:true},
      {name:"三六零", code:"601360", seg:"AI应用/云软件", note:"安全+AI 大模型（纳米搜索）", def:true},
      {name:"昆仑万维", code:"300418", seg:"AI应用/云软件", note:"天工大模型+AI 应用", def:true},
      // —— 备选池 ——
      {name:"芯原股份", code:"688521", seg:"AI芯片", note:"芯片 IP 授权，AI SoC 设计服务", def:false},
      {name:"复旦微电", code:"688385", seg:"AI芯片", note:"FPGA+AI 芯片，国产算力补充", def:false},
      {name:"澜起科技", code:"688008", seg:"AI芯片", note:"内存接口/算力互联芯片（PCIe Retimer/MRCD）", def:false},
      {name:"太辰光", code:"300570", seg:"光模块/光通信", note:"光器件/光纤连接器；股性30.2[高弹性]", def:true},
      {name:"剑桥科技", code:"603083", seg:"光模块/光通信", note:"高速光模块（800G）；股性23.4[高弹性]", def:true},
      {name:"菲菱科思", code:"301191", seg:"PCB/网络/连接", note:"交换机/网络设备代工", def:false},
      {name:"立讯精密", code:"002475", seg:"PCB/网络/连接", note:"服务器连接/铜缆，AI 硬件组装", def:false},
      {name:"云赛智联", code:"600602", seg:"液冷/电源/IDC", note:"上海国资 IDC/算力", def:false},
      {name:"首都在线", code:"300846", seg:"液冷/电源/IDC", note:"算力云/边缘计算", def:false},
      {name:"拓尔思", code:"300229", seg:"AI应用/云软件", note:"AI 大数据/政务大模型", def:false},
      {name:"云天励飞", code:"688343", seg:"AI应用/云软件", note:"AI 芯片+算法，边缘 AI", def:false},
      // —— 扩充备选（主板+创业板） ——
      {name:"紫光国微", code:"002049", seg:"AI芯片", note:"FPGA+特种 IC，算力加速/信创", def:false},
      {name:"全志科技", code:"300458", seg:"AI芯片", note:"端侧 AI SoC（智能硬件/机器人）", def:false},
      {name:"中国长城", code:"000066", seg:"服务器/整机", note:"中国电子信创整机（飞腾平台）", def:false},
      {name:"四川长虹", code:"600839", seg:"服务器/整机", note:"参股华鲲振宇，算力整机+信创", def:false},
      {name:"联特科技", code:"301205", seg:"光模块/光通信", note:"数通光模块（800G）；股性26.5[高弹性]", def:true},
      {name:"长芯博创", code:"300548", seg:"光模块/光通信", note:"光器件/硅光模块；股性24.9[高弹性]", def:true},
      {name:"青山纸业", code:"600103", seg:"光模块/光通信", note:"造纸主业+跨界光模块（子公司恒宝通 400G 试产/800G 试制），AI 算力题材；2026-08 曾 3 连板", def:false},
      {name:"星网锐捷", code:"002396", seg:"PCB/网络/连接", note:"锐捷网络母公司，网络设备；股性18.3[高弹性]", def:true},
      {name:"兴森科技", code:"002436", seg:"PCB/网络/连接", note:"FCBGA 封装载板国产化；股性27.4[高弹性]", def:true},
      {name:"神宇股份", code:"300563", seg:"PCB/网络/连接", note:"高速线缆/连接组件；股性16.2[高弹性]", def:true},
      // —— 2026-09 补缺：PCB/覆铜板/高速铜缆（AI 算力 PCB 扩面） ——
      {name:"金安国纪", code:"002636", seg:"PCB/网络/连接", note:"覆铜板(CCL)，AI/服务器 CCL 涨价受益", def:false},
      {name:"华正新材", code:"603186", seg:"PCB/网络/连接", note:"高频高速覆铜板，AI 服务器/载板材料", def:false},
      {name:"中英科技", code:"300936", seg:"PCB/网络/连接", note:"高频覆铜板(5G/卫星/CPO)", def:false},
      {name:"世运电路", code:"603920", seg:"PCB/网络/连接", note:"PCB(汽车+AI 服务器，特斯拉链)", def:false},
      {name:"奥士康", code:"002913", seg:"PCB/网络/连接", note:"PCB(服务器/AI 算力板)", def:false},
      {name:"博敏电子", code:"603936", seg:"PCB/网络/连接", note:"PCB(汽车/服务器)", def:false},
      {name:"明阳电路", code:"300739", seg:"PCB/网络/连接", note:"PCB(服务器/数据中心)", def:false},
      {name:"依顿电子", code:"603328", seg:"PCB/网络/连接", note:"PCB(汽车/服务器)", def:false},
      {name:"金信诺", code:"300252", seg:"PCB/网络/连接", note:"高速线缆/连接(AI 铜连接)", def:false},
      {name:"新亚电子", code:"605277", seg:"PCB/网络/连接", note:"高速通信线缆(AI 服务器)", def:false},
      {name:"科士达", code:"002518", seg:"液冷/电源/IDC", note:"数据中心电源/UPS+储能", def:false},
      {name:"佳力图", code:"603912", seg:"液冷/电源/IDC", note:"数据中心精密温控/液冷", def:false},
      {name:"依米康", code:"300249", seg:"液冷/电源/IDC", note:"数据中心温控/液冷", def:false},
      {name:"易点天下", code:"301171", seg:"AI应用/云软件", note:"AI 营销出海；股性32.5[高弹性]", def:true},
      {name:"蓝色光标", code:"300058", seg:"AI应用/云软件", note:"AI 营销龙头；股性15.2[高弹性]", def:true},
      // —— 2026-09 新增：数据云/AI软件（Snowflake 大涨映射） ——
      {name:"国投智能", code:"300188", seg:"AI应用/云软件", note:"大数据分析+AI 取证(对标 Palantir)", def:true},
      {name:"每日互动", code:"300766", seg:"AI应用/云软件", note:"数据智能/用户画像(对标 Palantir)", def:true},
      {name:"泛微网络", code:"603039", seg:"AI应用/云软件", note:"OA 协同/工作流(对标 ServiceNow)", def:true},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"澳弘电子", code:"605058", seg:"PCB/网络/连接", note:"PCB 单双面/多层板（家电、工控、服务器）", def:false},
      {name:"四会富仕", code:"300852", seg:"PCB/网络/连接", note:"PCB（工控、汽车、服务器）", def:false},
      {name:"超声电子", code:"000823", seg:"PCB/网络/连接", note:"PCB/覆铜板+液晶显示模组", def:false},
      {name:"威尔高", code:"301251", seg:"PCB/网络/连接", note:"PCB（工业电源、显示、服务器）", def:false},
      // —— 2026-10-03 新增：池外近期强势股（20 日涨幅≥35%·流通≥30亿，均 AI 算力 PCB 环节） ——
      {name:"满坤科技", code:"301132", seg:"PCB/网络/连接", note:"PCB，深度卡位 AI 算力基础设施（服务器/高多层板）", def:false},
      {name:"迅捷兴", code:"688655", seg:"PCB/网络/连接", note:"PCB，定增加码高多层/HDI 产线技改（科创板）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"魅视科技", code:"001229", seg:"服务器/整机", note:"原「一年涨停≥10次」池 · 行业 计算机设备 · 近一年涨停 15 次（末日 2026-10-13）· 流通 30.8 亿", def:false, board:"main"},
      {name:"广合科技", code:"001389", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 15 次（末日 2026-09-21）· 流通 212.6 亿", def:false, board:"main"},
      {name:"贤丰控股", code:"002141", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 20 次（末日 2026-09-22）· 流通 57.6 亿", def:false, board:"main"},
      {name:"ST达华", code:"002512", seg:"服务器/整机", note:"原「一年涨停≥10次」池 · 行业 计算机设备 · 近一年涨停 28 次（末日 2026-07-30）· 流通 39.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST英飞", code:"002528", seg:"服务器/整机", note:"原「一年涨停≥10次」池 · 行业 计算机设备 · 近一年涨停 35 次（末日 2026-09-17）· 流通 65.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"宝鼎科技", code:"002552", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 23 次（末日 2026-08-20）· 流通 153.4 亿", def:false, board:"main"},
      {name:"中京电子", code:"002579", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 17 次（末日 2026-10-13）· 流通 95.9 亿", def:false, board:"main"},
      {name:"金溢科技", code:"002869", seg:"服务器/整机", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 计算机设备 · 机构1席 · 净买 0.01亿（买 0.41亿 / 卖 0.40亿）· 当日 +6.32%（2026-10-12）", def:false, board:"main"},
      {name:"盛视科技", code:"002990", seg:"服务器/整机", note:"原「一年涨停≥10次」池 · 行业 计算机设备 · 近一年涨停 17 次（末日 2026-10-12）· 流通 80.2 亿", def:false, board:"main"},
      {name:"海星股份", code:"603115", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 25 次（末日 2026-08-14）· 流通 151.6 亿", def:false, board:"main"},
      {name:"红板科技", code:"603459", seg:"PCB/网络/连接", note:"原「一年涨停≥10次」池 · 行业 元件 · 近一年涨停 12 次（末日 2026-08-31）· 流通 62.9 亿", def:false, board:"main"},
      {name:"淳中科技", code:"603516", seg:"服务器/整机", note:"原「一年涨停≥10次」池 · 行业 计算机设备 · 近一年涨停 14 次（末日 2026-07-21）· 流通 145.9 亿", def:false, board:"main"}
    ,
      {name:"声迅股份", code:"003004", seg:"服务器/整机", note:"涨停 · 封单0.83亿 · 成交0.63亿 · +10.01% · 东财行业 计算机设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"苏州科达", code:"603660", seg:"服务器/整机", note:"涨停 · 封单0.02亿 · 成交0.87亿 · +9.98% · 东财行业 计算机设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 军工商业航天 ============
  defense: {
    label: "🚀 军工商业航天",
    segOrder: ["航空航天整机", "军工电子/元器件", "商业航天/无人机", "船舶/兵器", "军工材料"],
    stocks: [
      {name:"中航沈飞", code:"600760", seg:"航空航天整机", note:"歼击机整机龙头，订单饱满", def:true},
      {name:"航发动力", code:"600893", seg:"航空航天整机", note:"航空发动机整机龙头", def:true},
      {name:"中航西飞", code:"000768", seg:"航空航天整机", note:"大飞机/运输机整机", def:true},
      {name:"中国卫星", code:"600118", seg:"航空航天整机", note:"卫星制造+应用，商业航天", def:true},
      {name:"中航光电", code:"002179", seg:"军工电子/元器件", note:"军工连接器龙头", def:true},
      {name:"航天电子", code:"600879", seg:"军工电子/元器件", note:"航天电子测控+无人机", def:true},
      {name:"海格通信", code:"002465", seg:"军工电子/元器件", note:"军工通信+北斗", def:true},
      {name:"国睿科技", code:"600562", seg:"军工电子/元器件", note:"雷达（国睿子集团）", def:true},
      {name:"航天彩虹", code:"002389", seg:"商业航天/无人机", note:"无人机龙头（彩虹系列）", def:true},
      {name:"天银机电", code:"300342", seg:"商业航天/无人机", note:"星敏感器/商业航天配套", def:true},
      {name:"铖昌科技", code:"001270", seg:"商业航天/无人机", note:"卫星载荷 T/R 芯片", def:true},
      {name:"上海瀚讯", code:"300762", seg:"商业航天/无人机", note:"军工宽带通信", def:true},
      {name:"中国船舶", code:"600150", seg:"船舶/兵器", note:"船舶总装龙头", def:true},
      {name:"中兵红箭", code:"000519", seg:"船舶/兵器", note:"弹药+超硬材料", def:true},
      {name:"内蒙一机", code:"600967", seg:"船舶/兵器", note:"坦克装甲车", def:true},
      {name:"光威复材", code:"300699", seg:"军工材料", note:"碳纤维龙头", def:true},
      {name:"钢研高纳", code:"300034", seg:"军工材料", note:"高温合金龙头", def:true},
      // —— 扩充默认 ——
      {name:"洪都航空", code:"600316", seg:"航空航天整机", note:"教练机/导弹", def:true},
      {name:"中直股份", code:"600038", seg:"航空航天整机", note:"直升机", def:true},
      {name:"航发控制", code:"000738", seg:"航空航天整机", note:"发动机控制系统", def:true},
      {name:"中航重机", code:"600765", seg:"航空航天整机", note:"锻件龙头", def:true},
      {name:"振华科技", code:"000733", seg:"军工电子/元器件", note:"军工电子元器件平台", def:true},
      {name:"高德红外", code:"002414", seg:"军工电子/元器件", note:"红外/制导", def:true},
      {name:"北斗星通", code:"002151", seg:"商业航天/无人机", note:"北斗导航", def:true},
      {name:"华力创通", code:"300045", seg:"商业航天/无人机", note:"卫星导航仿真", def:true},
      {name:"中船防务", code:"600685", seg:"船舶/兵器", note:"军船/海工", def:true},
      {name:"中国动力", code:"600482", seg:"船舶/兵器", note:"船用动力", def:true},
      {name:"抚顺特钢", code:"600399", seg:"军工材料", note:"军工特钢", def:true},
      {name:"中简科技", code:"300777", seg:"军工材料", note:"碳纤维", def:true},
      // —— 扩充备选 ——
      {name:"鸿远电子", code:"603267", seg:"军工电子/元器件", note:"军品电容", def:false},
      {name:"火炬电子", code:"603678", seg:"军工电子/元器件", note:"陶瓷电容", def:false},
      {name:"宏达电子", code:"300726", seg:"军工电子/元器件", note:"钽电容；股性16.6[高弹性]", def:true},
      {name:"航天科技", code:"000901", seg:"商业航天/无人机", note:"航天配套", def:false},
      {name:"航天发展", code:"000547", seg:"商业航天/无人机", note:"电子对抗/通信", def:false},
      {name:"雷科防务", code:"002413", seg:"商业航天/无人机", note:"雷达/北斗", def:false},
      {name:"长城军工", code:"601606", seg:"船舶/兵器", note:"弹药", def:false},
      {name:"图南股份", code:"300855", seg:"军工材料", note:"高温合金", def:false},
      {name:"宝钛股份", code:"600456", seg:"军工材料", note:"钛材", def:false},
      // —— 2026-08 补缺：雷达/无人机发动机 ——
      {name:"四创电子", code:"600990", seg:"军工电子/元器件", note:"雷达(预警机/低空监视)，中电博微系", def:true},
      {name:"宗申动力", code:"001696", seg:"商业航天/无人机", note:"无人机发动机/航空动力", def:true},
      // —— 科创板补缺（需交易权限） ——
      {name:"铂力特", code:"688333", seg:"军工材料", note:"金属增材制造(3D打印)龙头，航空航天(科创板)", def:false},
      {name:"*ST航图", code:"688066", seg:"商业航天/无人机", note:"卫星遥感(SAR 星座)+无人机(科创板)", def:false},
      // —— 2026-10-13 补缺 11 条（用户点名「补充军工…」；全部池外、逐条用腾讯报价核实过代码↔公司；流通取当日实测值） ——
      {name:"北方导航", code:"600435", seg:"船舶/兵器", note:"制导控制/弹药总体（流通 173.9 亿）", def:true},
      {name:"新余国科", code:"300722", seg:"船舶/兵器", note:"火工品/引信（流通 59.3 亿）", def:true},
      {name:"国科军工", code:"688543", seg:"船舶/兵器", note:"弹药及固体发动机（流通 109.1 亿，科创板）", def:true},
      {name:"光电股份", code:"600184", seg:"军工电子/元器件", note:"军用光电/精确制导（流通 95.7 亿）", def:true},
      {name:"新雷能", code:"300593", seg:"军工电子/元器件", note:"军用电源/DC-DC（流通 119.8 亿）", def:true},
      {name:"景嘉微", code:"300474", seg:"军工电子/元器件", note:"军用 GPU/图形显控（★跨链 ai，流通 210.0 亿）", def:true},
      {name:"久之洋", code:"300516", seg:"军工电子/元器件", note:"红外/激光（流通 83.2 亿）", def:true},
      {name:"大立科技", code:"002214", seg:"军工电子/元器件", note:"红外热像（流通 80.1 亿）", def:true},
      {name:"中航机载", code:"600372", seg:"航空航天整机", note:"机载系统（原中航电子，流通 547.3 亿）", def:true},
      {name:"立航科技", code:"603261", seg:"航空航天整机", note:"航空地面保障装备（流通 38.4 亿）", def:true},
      {name:"超卓航科", code:"688237", seg:"航空航天整机", note:"航空维修/冷喷涂增材（流通 54.8 亿，科创板）", def:true}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"银河电子", code:"002519", seg:"船舶/兵器", note:"原「一年涨停≥10次」池 · 行业 地面兵装Ⅱ · 近一年涨停 15 次（末日 2026-09-11）· 流通 62.0 亿", def:false, board:"main"},
      {name:"*ST天箭", code:"002977", seg:"军工电子/元器件", note:"原「一年涨停≥10次」池 · 行业 军工电子Ⅱ · 近一年涨停 15 次（末日 2026-07-23）· 流通 11.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"中天火箭", code:"003009", seg:"航空航天整机", note:"原「一年涨停≥10次」池 · 行业 航天装备Ⅱ · 近一年涨停 11 次（末日 2026-07-10）· 流通 70.9 亿", def:false, board:"main"},
      {name:"航发科技", code:"600391", seg:"航空航天整机", note:"原「一年涨停≥10次」池 · 行业 航空装备Ⅱ · 近一年涨停 13 次（末日 2026-10-13）· 流通 128.0 亿", def:false, board:"main"}
    ,
      {name:"松发股份", code:"603268", seg:"船舶/兵器", note:"龙虎榜净买-3.24亿（买4.35亿/卖7.59亿） · 当日-7.84% · 东财行业 航海装备Ⅱ（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"睿创微纳", code:"688002", seg:"军工电子/元器件", note:"龙虎榜净买-1.65亿（买5.43亿/卖7.07亿） · 当日-15.42% · 东财行业 军工电子Ⅱ（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"star", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"西测测试", code:"301306", seg:"军工电子/元器件", note:"炸板 · 成交8.89亿 · +11.78% · 炸板1次 · 东财行业 军工电子Ⅱ（自动补链 2026-11-09 炸板池）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 电力电网核电 ============
  power: {
    label: "🔌 电力电网核电",
    segOrder: ["电网/特高压设备", "核电", "电力运营", "风电", "电力信息化", "储能"],
    stocks: [
      {name:"国电南瑞", code:"600406", seg:"电网/特高压设备", note:"电网自动化龙头", def:true},
      {name:"许继电气", code:"000400", seg:"电网/特高压设备", note:"特高压直流设备", def:true},
      {name:"平高电气", code:"600312", seg:"电网/特高压设备", note:"特高压开关", def:true},
      {name:"思源电气", code:"002028", seg:"电网/特高压设备", note:"输配电设备民企龙头", def:true},
      {name:"特变电工", code:"600089", seg:"电网/特高压设备", note:"变压器/特高压+多晶硅", def:true},
      {name:"中国西电", code:"601179", seg:"电网/特高压设备", note:"输变电央企", def:true},
      {name:"中国核电", code:"601985", seg:"核电", note:"核电运营龙头", def:true},
      {name:"中国广核", code:"003816", seg:"核电", note:"核电运营", def:true},
      {name:"东方电气", code:"600875", seg:"核电", note:"发电设备央企", def:true},
      {name:"应流股份", code:"603308", seg:"核电", note:"核电铸件/两机叶片", def:true},
      {name:"华能国际", code:"600011", seg:"电力运营", note:"火电龙头", def:true},
      {name:"国电电力", code:"600795", seg:"电力运营", note:"火电+新能源", def:true},
      {name:"远光软件", code:"002063", seg:"电力信息化", note:"电力信息化", def:true},
      {name:"林洋能源", code:"601222", seg:"储能", note:"智能电表+储能", def:true},
      {name:"阳光电源", code:"300274", seg:"储能", note:"光伏逆变器+储能龙头", def:true},
      // —— 扩充默认 ——
      {name:"海兴电力", code:"603556", seg:"电网/特高压设备", note:"智能电表出海", def:true},
      {name:"三星电气", code:"601567", seg:"电网/特高压设备", note:"智能电表+医疗", def:true},
      {name:"江苏神通", code:"002438", seg:"核电", note:"核电阀门", def:true},
      {name:"华电国际", code:"600027", seg:"电力运营", note:"火电龙头", def:true},
      {name:"大唐发电", code:"601991", seg:"电力运营", note:"火电", def:true},
      {name:"长江电力", code:"600900", seg:"电力运营", note:"水电之王", def:true},
      {name:"国投电力", code:"600886", seg:"电力运营", note:"水电+火电", def:true},
      {name:"皖能电力", code:"000543", seg:"电力运营", note:"火电+核电参股", def:true},
      {name:"协鑫能科", code:"002015", seg:"电力运营", note:"清洁能源运营(燃气热电联产)+算力/数据中心(AIDC 智算)+储能/换电/虚拟电厂；协鑫系，光伏+绿电", def:true},
      {name:"国网信通", code:"600131", seg:"电力信息化", note:"电网数字化", def:true},
      {name:"科陆电子", code:"002121", seg:"储能", note:"储能/智能电网", def:true},
      // —— 扩充备选 ——
      {name:"良信股份", code:"002706", seg:"电网/特高压设备", note:"低压电器", def:false},
      {name:"积成电子", code:"002339", seg:"电网/特高压设备", note:"电网自动化", def:false},
      {name:"中核科技", code:"000777", seg:"核电", note:"核电阀门", def:false},
      {name:"兰石重装", code:"603169", seg:"核电", note:"核电装备", def:false},
      {name:"融发核电", code:"002366", seg:"核电", note:"核电设备", def:false},
      {name:"智光电气", code:"002169", seg:"储能", note:"电气节能/储能", def:false},
      {name:"金智科技", code:"002090", seg:"电力信息化", note:"电力自动化", def:false},
      // —— 2026-09 补缺：电力信息化 ——
      {name:"朗新科技", code:"300682", seg:"电力信息化", note:"电力营销/能源互联网，虚拟电厂", def:false},
      {name:"恒华科技", code:"300365", seg:"电力信息化", note:"电网设计信息化，BIM+AI", def:false},
      // —— 2026-08 补缺：风电（十五五新型电力系统主线） ——
      {name:"金风科技", code:"002202", seg:"风电", note:"风电整机龙头，全球化", def:true},
      {name:"明阳智能", code:"601615", seg:"风电", note:"海上风电整机龙头", def:true},
      {name:"大金重工", code:"002487", seg:"风电", note:"风电塔筒/管桩龙头", def:true},
      {name:"东方电缆", code:"603606", seg:"风电", note:"海缆龙头(风电+电网)", def:true},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"闽东电力", code:"000993", seg:"电力运营", note:"福建水电/电力运营", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"深南电A", code:"000037", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 11 次（末日 2026-08-03）· 流通 30.3 亿", def:false, board:"main"},
      {name:"顺钠股份", code:"000533", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 24 次（末日 2026-08-26）· 流通 67.8 亿", def:false, board:"main"},
      {name:"粤电力Ａ", code:"000539", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 10 次（末日 2026-07-20）· 流通 127.8 亿", def:false, board:"main"},
      {name:"韶能股份", code:"000601", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 13 次（末日 2026-07-02）· 流通 65.3 亿", def:false, board:"main"},
      {name:"惠天热电", code:"000692", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 10 次（末日 2026-09-30）· 流通 23.8 亿", def:false, board:"main"},
      {name:"新能泰山", code:"000720", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 20 次（末日 2026-09-16）· 流通 45.4 亿", def:false, board:"main"},
      {name:"华菱线缆", code:"001208", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 12 次（末日 2026-08-03）· 流通 40.5 亿", def:false, board:"main"},
      {name:"金房能源", code:"001210", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 10 次（末日 2026-08-20）· 流通 32.6 亿", def:false, board:"main"},
      {name:"百通能源", code:"001376", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 15 次（末日 2026-09-21）· 流通 26.4 亿", def:false, board:"main"},
      {name:"豫能控股", code:"001896", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 19 次（末日 2026-09-14）· 流通 152.9 亿", def:false, board:"main"},
      {name:"三变科技", code:"002112", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 14 次（末日 2026-08-10）· 流通 36.2 亿", def:false, board:"main"},
      {name:"中电鑫龙", code:"002298", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 10 次（末日 2026-09-18）· 流通 55.1 亿", def:false, board:"main"},
      {name:"太阳电缆", code:"002300", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 20 次（末日 2026-09-18）· 流通 57.6 亿", def:false, board:"main"},
      {name:"中利集团", code:"002309", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 17 次（末日 2026-07-28）· 流通 66.9 亿", def:false, board:"main"},
      {name:"柘中股份", code:"002346", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 11 次（末日 2026-09-14）· 流通 76.1 亿", def:false, board:"main"},
      {name:"众业达", code:"002441", seg:"电网/特高压设备", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电网设备 · 涨停 · 封单 0.15亿 · 成交 2.55亿 · +10.04%（2026-10-12）", def:false, board:"main"},
      {name:"摩恩电气", code:"002451", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 12 次（末日 2026-08-25）· 流通 34.3 亿", def:false, board:"main"},
      {name:"汉缆股份", code:"002498", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 21 次（末日 2026-09-09）· 流通 206.9 亿", def:false, board:"main"},
      {name:"天顺风能", code:"002531", seg:"风电", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 风电设备 · 涨停 · 封单 2.15亿 · 成交 8.40亿 · +9.97%（2026-10-12）", def:false, board:"main"},
      {name:"通达股份", code:"002560", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 12 次（末日 2026-09-14）· 流通 40.3 亿", def:false, board:"main"},
      {name:"*ST华西", code:"002630", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 其他电源设备Ⅱ · 近一年涨停 21 次（末日 2026-10-08）· 流通 20.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"远程股份", code:"002692", seg:"电网/特高压设备", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电网设备 · 2连板 · 封单 0.77亿 · 成交 2.66亿 · +10.08%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"麦格米特", code:"002851", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 其他电源设备Ⅱ · 近一年涨停 12 次（末日 2026-07-31）· 流通 502.7 亿", def:false, board:"main"},
      {name:"泰永长征", code:"002927", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 12 次（末日 2026-06-16）· 流通 35.9 亿", def:false, board:"main"},
      {name:"金时科技", code:"002951", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 其他电源设备Ⅱ · 近一年涨停 21 次（末日 2026-10-08）· 流通 61.6 亿", def:false, board:"main"},
      {name:"华盛昌", code:"002980", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 26 次（末日 2026-10-13）· 流通 117.5 亿", def:false, board:"main"},
      {name:"浙江新能", code:"600032", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 10 次（末日 2026-09-29）· 流通 177.9 亿", def:false, board:"main"},
      {name:"长城电工", code:"600192", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 14 次（末日 2026-10-12）· 流通 35.6 亿", def:false, board:"main"},
      {name:"宝光股份", code:"600379", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 12 次（末日 2026-08-12）· 流通 43.4 亿", def:false, board:"main"},
      {name:"华电辽能", code:"600396", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 28 次（末日 2026-08-03）· 流通 172.3 亿", def:false, board:"main"},
      {name:"京能电力", code:"600578", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 10 次（末日 2026-07-29）· 流通 346.8 亿", def:false, board:"main"},
      {name:"华电能源", code:"600726", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 22 次（末日 2026-08-13）· 流通 361.8 亿", def:false, board:"main"},
      {name:"华银电力", code:"600744", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 12 次（末日 2026-09-10）· 流通 121.1 亿", def:false, board:"main"},
      {name:"金开新能", code:"600821", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 11 次（末日 2026-08-13）· 流通 109.0 亿", def:false, board:"main"},
      {name:"远东股份", code:"600869", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 15 次（末日 2026-09-09）· 流通 367.1 亿", def:false, board:"main"},
      {name:"吉鑫科技", code:"601218", seg:"风电", note:"原「一年涨停≥10次」池 · 行业 风电设备 · 近一年涨停 10 次（末日 2026-09-28）· 流通 53.9 亿", def:false, board:"main"},
      {name:"风范股份", code:"601700", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 16 次（末日 2026-08-28）· 流通 70.2 亿", def:false, board:"main"},
      {name:"锡华科技", code:"603248", seg:"风电", note:"原「一年涨停≥10次」池 · 行业 风电设备 · 近一年涨停 11 次（末日 2026-09-18）· 流通 14.5 亿", def:false, board:"main"},
      {name:"杭电股份", code:"603618", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 28 次（末日 2026-09-02）· 流通 210.7 亿", def:false, board:"main"},
      {name:"白云电器", code:"603861", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 13 次（末日 2026-07-23）· 流通 58.3 亿", def:false, board:"main"},
      {name:"长城科技", code:"603897", seg:"电网/特高压设备", note:"原「一年涨停≥10次」池 · 行业 电网设备 · 近一年涨停 10 次（末日 2026-08-12）· 流通 55.2 亿", def:false, board:"main"},
      {name:"新中港", code:"605162", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 17 次（末日 2026-09-17）· 流通 43.3 亿", def:false, board:"main"},
      {name:"恒盛能源", code:"605580", seg:"电力运营", note:"原「一年涨停≥10次」池 · 行业 电力 · 近一年涨停 14 次（末日 2026-09-14）· 流通 53.8 亿", def:false, board:"main"},
      {name:"金冠电气", code:"688517", seg:"电网/特高压设备", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电网设备 · 涨停 · 封单 0.31亿 · 成交 4.71亿 · +20.00%（2026-10-12）", def:false, board:"star"}
    ,
      {name:"维通利", code:"001393", seg:"电网/特高压设备", note:"涨停 · 封单0.18亿 · 成交2.69亿 · +10.00% · 东财行业 电网设备（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"新能股份", code:"000595", seg:"电力运营", note:"炸板 · 成交5.67亿 · +2.42% · 炸板2次 · 东财行业 电力（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"立新能源", code:"001258", seg:"电力运营", note:"涨停 · 封单1.44亿 · 成交3.16亿 · +10.00% · 东财行业 电力（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"东方新能", code:"002310", seg:"电力运营", note:"2连板 · 封单2.32亿 · 成交2.07亿 · +9.91% · 东财行业 电力（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"顺发恒能", code:"000631", seg:"电力运营", note:"炸板 · 成交1.34亿 · +3.93% · 炸板2次 · 东财行业 电力（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"乐山电力", code:"600644", seg:"电力运营", note:"炸板 · 成交5.57亿 · +8.25% · 炸板2次 · 东财行业 电力（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"信通电子", code:"001388", seg:"电网/特高压设备", note:"涨停 · 封单0.31亿 · 成交2.67亿 · +10.01% · 东财行业 电网设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 券商 ============
  broker: {
    label: "💰 券商",
    segOrder: ["头部券商", "中型券商", "互联网金融"],
    stocks: [
      {name:"中信证券", code:"600030", seg:"头部券商", note:"行业龙头", def:true},
      {name:"华泰证券", code:"601688", seg:"头部券商", note:"财富管理/科技券商", def:true},
      {name:"国泰海通", code:"601211", seg:"头部券商", note:"合并后头部券商", def:true},
      {name:"中金公司", code:"601995", seg:"头部券商", note:"投行/机构业务", def:true},
      {name:"招商证券", code:"600999", seg:"头部券商", note:"头部综合券商", def:true},
      {name:"广发证券", code:"000776", seg:"中型券商", note:"投行/资管强", def:true},
      {name:"申万宏源", code:"000166", seg:"中型券商", note:"综合券商", def:true},
      {name:"中国银河", code:"601881", seg:"中型券商", note:"经纪业务强", def:true},
      {name:"国信证券", code:"002736", seg:"中型券商", note:"综合券商", def:true},
      {name:"东方财富", code:"300059", seg:"互联网金融", note:"互联网券商+基金代销龙头", def:true},
      {name:"指南针", code:"300803", seg:"互联网金融", note:"金融信息服务/证券软件", def:true},
      // —— 2026-09 补充：小盘弹性券商（原券商池全是大盘股，弹性不足） ——
      {name:"华林证券", code:"002945", seg:"中型券商", note:"小盘券商[弹性]；经纪+自营弹性大", def:true},
      {name:"首创证券", code:"601136", seg:"中型券商", note:"次新小盘券商[弹性]", def:true},
      {name:"天风证券", code:"601162", seg:"中型券商", note:"小盘券商[弹性]；研究+自营", def:true},
      {name:"太平洋", code:"601099", seg:"中型券商", note:"低价小盘券商[弹性]", def:true},
      {name:"信达证券", code:"601059", seg:"中型券商", note:"AMC 系券商[弹性]", def:false},
      {name:"国联民生", code:"601456", seg:"中型券商", note:"并购重组+区域券商", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"*ST九鼎", code:"600053", seg:"互联网金融", note:"原「一年涨停≥10次」池 · 行业 多元金融 · 近一年涨停 10 次（末日 2026-09-28）· 流通 31.2 亿 · **⚠ ST**", def:false, board:"main"}
    ]
  },
  // ============ 机器人 ============
  robot: {
    label: "🤖 机器人",
    segOrder: ["整机", "减速器/丝杠", "电机/执行器", "传感器/灵巧手", "总成/结构件"],
    stocks: [
      {name:"埃斯顿", code:"002747", seg:"整机", note:"国产工业机器人龙头", def:true},
      {name:"拓斯达", code:"300607", seg:"整机", note:"工业机器人+注塑机", def:true},
      {name:"博实股份", code:"002698", seg:"整机", note:"特种机器人/智能装备", def:true},
      {name:"双环传动", code:"002472", seg:"减速器/丝杠", note:"RV 减速器+齿轮", def:true},
      {name:"中大力德", code:"002896", seg:"减速器/丝杠", note:"减速器/电机一体化", def:true},
      {name:"五洲新春", code:"603667", seg:"减速器/丝杠", note:"丝杠/轴承", def:true},
      {name:"贝斯特", code:"300580", seg:"减速器/丝杠", note:"滚珠丝杠/精密零部件", def:true},
      {name:"恒立液压", code:"601100", seg:"减速器/丝杠", note:"液压件龙头+丝杠布局", def:true},
      {name:"鸣志电器", code:"603728", seg:"电机/执行器", note:"空心杯电机/步进电机", def:true},
      {name:"雷赛智能", code:"002979", seg:"电机/执行器", note:"运动控制/伺服", def:true},
      {name:"兆威机电", code:"003021", seg:"电机/执行器", note:"微型传动/灵巧手", def:true},
      {name:"江苏雷利", code:"300660", seg:"电机/执行器", note:"微型电机/执行器", def:true},
      {name:"柯力传感", code:"603662", seg:"传感器/灵巧手", note:"力传感器龙头", def:true},
      {name:"汉威科技", code:"300007", seg:"传感器/灵巧手", note:"传感器平台", def:true},
      {name:"三花智控", code:"002050", seg:"总成/结构件", note:"热管理+机器人执行器", def:true},
      {name:"拓普集团", code:"601689", seg:"总成/结构件", note:"汽车+机器人执行器总成", def:true},
      // —— 扩充默认 ——
      {name:"汇川技术", code:"300124", seg:"整机", note:"工控/伺服龙头，机器人核心部件", def:true},
      {name:"机器人", code:"300024", seg:"整机", note:"机器人国家队", alias:"新松", def:true},
      {name:"卧龙电驱", code:"600580", seg:"电机/执行器", note:"电机龙头+机器人布局", def:true},
      {name:"国茂股份", code:"603915", seg:"减速器/丝杠", note:"通用减速机", def:true},
      {name:"长盛轴承", code:"300718", seg:"减速器/丝杠", note:"自润滑轴承+丝杠", def:true},
      {name:"昊志机电", code:"300503", seg:"减速器/丝杠", note:"电主轴/谐波减速器", def:true},
      {name:"保隆科技", code:"603197", seg:"传感器/灵巧手", note:"传感器/空气悬架", def:true},
      {name:"旭升集团", code:"603305", seg:"总成/结构件", note:"铝压铸件", def:true},
      {name:"富临精工", code:"300432", seg:"总成/结构件", note:"减速器/电驱动", def:true},
      {name:"银轮股份", code:"002126", seg:"总成/结构件", note:"热管理", def:true},
      // —— 扩充备选 ——
      {name:"新时达", code:"002527", seg:"整机", note:"工业机器人+运控", def:false},
      {name:"秦川机床", code:"000837", seg:"减速器/丝杠", note:"精密机床/丝杠", def:false},
      {name:"华辰装备", code:"300809", seg:"减速器/丝杠", note:"磨床/丝杠", def:false},
      {name:"微光股份", code:"002801", seg:"电机/执行器", note:"微电机", def:false},
      {name:"大洋电机", code:"002249", seg:"电机/执行器", note:"电机", def:false},
      {name:"东华测试", code:"300354", seg:"传感器/灵巧手", note:"力学测试/传感器", def:false},
      {name:"安培龙", code:"301413", seg:"传感器/灵巧手", note:"压力/温控传感器", def:false},
      // —— 2026-08 补缺：丝杠 ——
      {name:"北特科技", code:"603009", seg:"减速器/丝杠", note:"丝杠/转向器，机器人丝杠布局", def:true},
      // —— 2026-09 补缺：行星滚柱丝杠 / 灵巧手 ——
      {name:"长龄液压", code:"605389", seg:"减速器/丝杠", note:"减速器+行星滚柱丝杠(人形机器人线性执行器)", def:true},
      {name:"双林股份", code:"300100", seg:"减速器/丝杠", note:"汽车零部件+机器人丝杠(10万套产线)", def:true},
      {name:"金沃股份", code:"300984", seg:"减速器/丝杠", note:"精密零部件+丝杠(轴承套圈转型)，净利+84%", def:true},
      {name:"日发精机", code:"002520", seg:"减速器/丝杠", note:"机床+丝杠(航空/机器人)", def:true},
      {name:"精锻科技", code:"300258", seg:"减速器/丝杠", note:"精密锻造+丝杠(齿轮/差速器)", def:true},
      {name:"震裕科技", code:"300953", seg:"总成/结构件", note:"电池结构件+机器人丝杠/灵巧手(已在锂电链)", def:false},
      // —— 科创板补缺（需交易权限） ——
      {name:"石头科技", code:"688169", seg:"整机", note:"扫地机器人龙头，机器人平台化布局(科创板)", def:true},
      {name:"埃夫特", code:"688165", seg:"整机", note:"工业机器人整机(科创板)", def:false},
      {name:"绿的谐波", code:"688017", seg:"减速器/丝杠", note:"谐波减速器龙头(科创板)", def:true},
      {name:"斯菱智驱", code:"301550", seg:"减速器/丝杠", note:"谐波减速器研发量产+机器人零部件（原斯菱股份，2025-12-29 更名）", def:true},
      {name:"步科股份", code:"688160", seg:"电机/执行器", note:"伺服系统/工控，人形机器人执行器(科创板)", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"襄阳轴承", code:"000678", seg:"减速器/丝杠", note:"轴承/等速万向节（汽车与机器人关节配套）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"冰轮环境", code:"000811", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 20 次（末日 2026-08-17）· 流通 359.7 亿", def:false, board:"main"},
      {name:"欧克科技", code:"001223", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 13 次（末日 2026-09-15）· 流通 26.4 亿", def:false, board:"main"},
      {name:"和泰机电", code:"001225", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 11 次（末日 2026-08-05）· 流通 30.5 亿", def:false, board:"main"},
      {name:"宏英智能", code:"001266", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 14 次（末日 2026-09-30）· 流通 21.8 亿", def:false, board:"main"},
      {name:"南矿集团", code:"001360", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 11 次（末日 2026-08-20）· 流通 22.2 亿", def:false, board:"main"},
      {name:"江顺科技", code:"001400", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 22 次（末日 2026-08-19）· 流通 26.6 亿", def:false, board:"main"},
      {name:"天奇股份", code:"002009", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 11 次（末日 2026-06-30）· 流通 54.0 亿", def:false, board:"main"},
      {name:"*ST东智", code:"002175", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 17 次（末日 2026-07-06）· 流通 30.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"方正电机", code:"002196", seg:"电机/执行器", note:"原「一年涨停≥10次」池 · 行业 电机Ⅱ · 近一年涨停 11 次（末日 2026-06-23）· 流通 47.4 亿", def:false, board:"main"},
      {name:"川润股份", code:"002272", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 12 次（末日 2026-05-22）· 流通 56.8 亿", def:false, board:"main"},
      {name:"巨力索具", code:"002342", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 19 次（末日 2026-09-28）· 流通 70.5 亿", def:false, board:"main"},
      {name:"中南文化", code:"002445", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 11 次（末日 2026-08-25）· 流通 77.4 亿", def:false, board:"main"},
      {name:"山东墨龙", code:"002490", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 18 次（末日 2026-10-08）· 流通 39.4 亿", def:false, board:"main"},
      {name:"通达动力", code:"002576", seg:"电机/执行器", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电机Ⅱ · 涨停 · 封单 0.30亿 · 成交 1.41亿 · +9.99%（2026-10-12）", def:false, board:"main"},
      {name:"*ST威领", code:"002667", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 31 次（末日 2026-10-13）· 流通 63.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST冀凯", code:"002691", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 17 次（末日 2026-07-31）· 流通 12.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"南兴股份", code:"002757", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 12 次（末日 2026-09-22）· 流通 49.9 亿", def:false, board:"main"},
      {name:"快意电梯", code:"002774", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 12 次（末日 2026-10-08）· 流通 51.2 亿", def:false, board:"main"},
      {name:"永和智控", code:"002795", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 11 次（末日 2026-09-21）· 流通 29.9 亿", def:false, board:"main"},
      {name:"*ST和科", code:"002816", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 18 次（末日 2026-06-30）· 流通 19.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"泰嘉股份", code:"002843", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 10 次（末日 2026-05-13）· 流通 35.4 亿", def:false, board:"main"},
      {name:"宇环数控", code:"002903", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 18 次（末日 2026-09-16）· 流通 25.8 亿", def:false, board:"main"},
      {name:"锋龙股份", code:"002931", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 29 次（末日 2026-07-31）· 流通 73.0 亿", def:false, board:"main"},
      {name:"宇晶股份", code:"002943", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 14 次（末日 2026-08-07）· 流通 48.7 亿", def:false, board:"main"},
      {name:"科瑞技术", code:"002957", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 18 次（末日 2026-09-16）· 流通 130.3 亿", def:false, board:"main"},
      {name:"博杰股份", code:"002975", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 19 次（末日 2026-09-07）· 流通 130.9 亿", def:false, board:"main"},
      {name:"泰坦股份", code:"003036", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 22 次（末日 2026-08-31）· 流通 84.7 亿", def:false, board:"main"},
      {name:"*ST海华", code:"600243", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 20 次（末日 2026-07-23）· 流通 15.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST标准", code:"600302", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 20 次（末日 2026-09-04）· 流通 22.3 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"江钨装备", code:"600397", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 20 次（末日 2026-08-27）· 流通 146.3 亿", def:false, board:"main"},
      {name:"卓郎智能", code:"600545", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 21 次（末日 2026-09-16）· 流通 64.7 亿", def:false, board:"main"},
      {name:"金自天正", code:"600560", seg:"整机", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 专用设备 · 涨停 · 封单 0.16亿 · 成交 0.80亿 · +10.01%（2026-10-12）", def:false, board:"main"},
      {name:"鲁信创投", code:"600783", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 17 次（末日 2026-08-19）· 流通 102.8 亿", def:false, board:"main"},
      {name:"中国一重", code:"601106", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 12 次（末日 2026-04-30）· 流通 205.1 亿", def:false, board:"main"},
      {name:"北自科技", code:"603082", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 12 次（末日 2026-09-16）· 流通 16.1 亿", def:false, board:"main"},
      {name:"宏盛股份", code:"603090", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 16 次（末日 2026-09-15）· 流通 34.7 亿", def:false, board:"main"},
      {name:"越剑智能", code:"603095", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 15 次（末日 2026-08-25）· 流通 34.6 亿", def:false, board:"main"},
      {name:"海鸥股份", code:"603269", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 14 次（末日 2026-08-31）· 流通 94.9 亿", def:false, board:"main"},
      {name:"大业股份", code:"603278", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 18 次（末日 2026-09-28）· 流通 33.7 亿", def:false, board:"main"},
      {name:"大元泵业", code:"603757", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 16 次（末日 2026-09-03）· 流通 134.9 亿", def:false, board:"main"},
      {name:"ST星农", code:"603789", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 14 次（末日 2026-07-08）· 流通 15.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"威派格", code:"603956", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 11 次（末日 2026-10-13）· 流通 46.5 亿", def:false, board:"main"},
      {name:"中电电机", code:"603988", seg:"电机/执行器", note:"原「一年涨停≥10次」池 · 行业 电机Ⅱ · 近一年涨停 11 次（末日 2026-08-20）· 流通 39.5 亿", def:false, board:"main"},
      {name:"联德股份", code:"605060", seg:"减速器/丝杠", note:"原「一年涨停≥10次」池 · 行业 通用设备 · 近一年涨停 13 次（末日 2026-08-17）· 流通 82.6 亿", def:false, board:"main"},
      {name:"同力天启", code:"605286", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 专用设备 · 近一年涨停 10 次（末日 2026-08-24）· 流通 40.3 亿", def:false, board:"main"},
      {name:"凯迪股份", code:"605288", seg:"整机", note:"原「一年涨停≥10次」池 · 行业 自动化设备 · 近一年涨停 16 次（末日 2026-09-30）· 流通 61.5 亿", def:false, board:"main"},
      {name:"花溪科技", code:"920895", seg:"整机", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 专用设备 · 机构1席 · 净买 -0.09亿（买 0.03亿 / 卖 0.13亿）· 当日 -5.17%（2026-10-12）", def:false, board:"bj"}
    ,
      {name:"冰山冷热", code:"000530", seg:"减速器/丝杠", note:"涨停 · 封单2.41亿 · 成交8.36亿 · +10.00% · 龙虎榜净买-0.27亿（买1.26亿/卖1.54亿） · 当日-3.76% · 东财行业 通用设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"宁波东力", code:"002164", seg:"减速器/丝杠", note:"炸板 · 成交16.24亿 · +5.46% · 炸板1次 · 东财行业 通用设备（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"海源复材", code:"002529", seg:"整机", note:"炸板 · 成交3.96亿 · -1.79% · 炸板3次 · 东财行业 专用设备（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"纽威股份", code:"603699", seg:"减速器/丝杠", note:"涨停 · 封单0.12亿 · 成交6.35亿 · +10.00% · 东财行业 通用设备（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"中邮科技", code:"688648", seg:"整机", note:"涨停 · 封单0.46亿 · 成交2.43亿 · +19.99% · 东财行业 专用设备（自动补链 2026-11-06）", def:false, board:"star", auto:"chainfill", added:"2026-11-06"},
      {name:"腾信精密", code:"920298", seg:"整机", note:"龙虎榜净买-0.19亿（买0.47亿/卖0.66亿） · 当日-3.25% · 东财行业 专用设备（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"bj", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"华丰股份", code:"605100", seg:"减速器/丝杠", note:"龙虎榜净买0.07亿（买1.27亿/卖1.20亿） · 当日-9.99% · 东财行业 通用设备（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"腾达科技", code:"001379", seg:"减速器/丝杠", note:"涨停 · 封单0.19亿 · 成交0.46亿 · +9.99% · 东财行业 通用设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"泰尔股份", code:"002347", seg:"减速器/丝杠", note:"涨停 · 封单0.68亿 · 成交2.01亿 · +10.06% · 东财行业 通用设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"中坚科技", code:"002779", seg:"整机", note:"炸板 · 成交6.02亿 · +9.34% · 炸板1次 · 东财行业 专用设备（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"祥明智能", code:"301226", seg:"电机/执行器", note:"涨停 · 封单0.54亿 · 成交1.21亿 · +20.00% · 东财行业 电机Ⅱ（自动补链 2026-11-09）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"},
      {name:"上海沪工", code:"603131", seg:"减速器/丝杠", note:"炸板 · 成交13.29亿 · +4.71% · 炸板4次 · 东财行业 通用设备（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"永创智能", code:"603901", seg:"整机", note:"炸板 · 成交5.27亿 · +8.15% · 炸板1次 · 东财行业 专用设备（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 创新药 ============
  drug: {
    label: "💊 创新药",
    segOrder: ["创新药", "CXO", "疫苗/生物制品", "医疗器械", "中药"],
    stocks: [
      {name:"恒瑞医药", code:"600276", seg:"创新药", note:"创新药一哥", def:true},
      {name:"复星医药", code:"600196", seg:"创新药", note:"医药平台", def:true},
      {name:"科伦药业", code:"002422", seg:"创新药", note:"科伦博泰 ADC 出海", def:true},
      {name:"贝达药业", code:"300558", seg:"创新药", note:"肺癌靶向药", def:true},
      {name:"信立泰", code:"002294", seg:"创新药", note:"慢病创新药", def:true},
      {name:"海思科", code:"002653", seg:"创新药", note:"麻醉/创新药", def:true},
      {name:"甘李药业", code:"603087", seg:"创新药", note:"胰岛素龙头", def:true},
      {name:"药明康德", code:"603259", seg:"CXO", note:"CXO 全球龙头", def:true},
      {name:"凯莱英", code:"002821", seg:"CXO", note:"CDMO", def:true},
      {name:"泰格医药", code:"300347", seg:"CXO", note:"临床 CRO 龙头", def:true},
      {name:"康龙化成", code:"300759", seg:"CXO", note:"全流程 CRO", def:true},
      {name:"昭衍新药", code:"603127", seg:"CXO", note:"安评龙头", def:true},
      {name:"智飞生物", code:"300122", seg:"疫苗/生物制品", note:"疫苗代理+自研", def:true},
      {name:"长春高新", code:"000661", seg:"疫苗/生物制品", note:"生长激素", def:true},
      {name:"天坛生物", code:"600161", seg:"疫苗/生物制品", note:"血制品龙头", def:true},
      // —— 扩充默认 ——
      {name:"华东医药", code:"000963", seg:"创新药", note:"创新药+医美双轮", def:true},
      {name:"丽珠集团", code:"000513", seg:"创新药", note:"微球制剂/创新药+原料药", def:true},
      {name:"健康元", code:"600380", seg:"创新药", note:"呼吸科用药+原料药", def:true},
      {name:"ST人福", code:"600079", seg:"创新药", note:"麻醉药龙头", def:true},
      {name:"通化东宝", code:"600867", seg:"创新药", note:"胰岛素+GLP-1 布局", def:true},
      {name:"华海药业", code:"600521", seg:"创新药", note:"原料药+制剂出海", def:true},
      {name:"博腾股份", code:"300363", seg:"CXO", note:"CDMO", def:true},
      {name:"九洲药业", code:"603456", seg:"CXO", note:"特色原料药+CDMO", def:true},
      {name:"沃森生物", code:"300142", seg:"疫苗/生物制品", note:"mRNA/疫苗平台", def:true},
      {name:"华兰生物", code:"002007", seg:"疫苗/生物制品", note:"血制品+疫苗", def:true},
      // —— 扩充备选 ——
      {name:"恩华药业", code:"002262", seg:"创新药", note:"中枢神经用药", def:false},
      {name:"药石科技", code:"300725", seg:"CXO", note:"分子砌块龙头；股性17.8[高弹性]", def:true},
      {name:"普洛药业", code:"000739", seg:"CXO", note:"原料药+CDMO", def:false},
      {name:"泓博医药", code:"301230", seg:"CXO", note:"药物发现 CRO", def:false},
      {name:"万泰生物", code:"603392", seg:"疫苗/生物制品", note:"HPV 疫苗", def:false},
      {name:"康泰生物", code:"300601", seg:"疫苗/生物制品", note:"疫苗平台", def:false},
      {name:"派林生物", code:"000403", seg:"疫苗/生物制品", note:"血制品", def:false},
      // —— 医疗器械/中药（2026-08 扩展） ——
      {name:"迈瑞医疗", code:"300760", seg:"医疗器械", note:"医疗器械一哥，监护/超声/IVD", def:true},
      {name:"乐普医疗", code:"300003", seg:"医疗器械", note:"心血管器械+药品平台", def:true},
      {name:"鱼跃医疗", code:"002223", seg:"医疗器械", note:"家用医疗器械龙头", def:true},
      {name:"开立医疗", code:"300633", seg:"医疗器械", note:"内窥镜/超声国产龙头", def:true},
      {name:"健帆生物", code:"300529", seg:"医疗器械", note:"血液灌流器龙头", def:true},
      {name:"大博医疗", code:"002901", seg:"医疗器械", note:"骨科耗材龙头", def:true},
      {name:"片仔癀", code:"600436", seg:"中药", note:"中药一哥，独家保密配方", def:true},
      {name:"云南白药", code:"000538", seg:"中药", note:"中药+健康品龙头", def:true},
      {name:"同仁堂", code:"600085", seg:"中药", note:"老字号中药龙头", def:true},
      {name:"华润三九", code:"000999", seg:"中药", note:"中药 OTC 龙头(999/昆药)", def:true},
      {name:"东阿阿胶", code:"000423", seg:"中药", note:"阿胶龙头，提价+回购", def:true},
      {name:"以岭药业", code:"002603", seg:"中药", note:"络病理论+中药创新药", def:true},
      // —— 医疗器械/中药备选 ——
      {name:"万东医疗", code:"600055", seg:"医疗器械", note:"医学影像(DR/CT)", def:false},
      {name:"白云山", code:"600332", seg:"中药", note:"广药系，王老吉+中药", def:false},
      {name:"太极集团", code:"600129", seg:"中药", note:"藿香正气液，国药入主", def:false},
      {name:"联影医疗", code:"688271", seg:"医疗器械", note:"高端影像设备龙头(科创板)", def:false},
      // —— 科创板创新药/疫苗/器械补充（需交易权限） ——
      {name:"百济神州", code:"688235", seg:"创新药", note:"创新药出海龙头(泽布替尼/替雷利珠单抗)，A+H 上市(科创板)", def:true},
      {name:"君实生物", code:"688180", seg:"创新药", note:"PD-1 特瑞普利单抗，海外授权(科创板)", def:false},
      {name:"荣昌生物", code:"688331", seg:"创新药", note:"ADC(维迪西妥单抗)+自免(泰它西普)(科创板)", def:false},
      // —— 非科创板创新药/生物药补充 ——
      {name:"康弘药业", code:"002773", seg:"创新药", note:"眼科创新生物药(朗沐/康柏西普)，抗VEGF 龙头", def:false},
      {name:"我武生物", code:"300357", seg:"创新药", note:"舌下脱敏治疗龙头(粉尘螨滴剂)，创新生物药", def:false},
      {name:"健友股份", code:"603707", seg:"创新药", note:"肝素制剂+注射剂出口(美国)，制剂转型", def:false},
      {name:"亿帆医药", code:"002019", seg:"创新药", note:"泛酸钙全球龙头+制剂+创新药", def:false},
      {name:"博雅生物", code:"300294", seg:"创新药", note:"血制品(华润系)", def:false},
      {name:"红日药业", code:"300026", seg:"创新药", note:"中药创新药(血必净)，抗感染", def:false},
      {name:"康希诺", code:"688185", seg:"疫苗/生物制品", note:"创新疫苗(流脑/结核/吸入式平台)(科创板)", def:false},
      {name:"心脉医疗", code:"688016", seg:"医疗器械", note:"主动脉/外周血管介入器械龙头(科创板)", def:false},
      {name:"惠泰医疗", code:"688617", seg:"医疗器械", note:"电生理/冠脉介入器械(科创板)", def:false},
      {name:"微电生理", code:"688351", seg:"医疗器械", note:"心脏电生理介入(三维标测)(科创板)", def:false},
      {name:"天智航", code:"688277", seg:"医疗器械", note:"骨科手术机器人龙头(天玑)，A股手术机器人第一股，对应美股直觉外科(达芬奇)(科创板)", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"百普赛斯", code:"301080", seg:"CXO", note:"重组蛋白/抗体试剂，CXO 与药企研发上游耗材", def:false},
      {name:"义翘神州", code:"301047", seg:"CXO", note:"生物试剂/重组蛋白与抗体，科研端上游", def:false},
      {name:"近岸蛋白", code:"688137", seg:"CXO", note:"重组蛋白/生物试剂，科研与药企研发上游（科创板）", def:false},
      {name:"奥浦迈", code:"688293", seg:"CXO", note:"细胞培养基（生物药上游关键耗材）（科创板）", def:false},
      {name:"成都先导", code:"688222", seg:"CXO", note:"药物发现 DEL 库（DNA 编码化合物库）（科创板）", def:false},
      {name:"采纳股份", code:"301122", seg:"医疗器械", note:"注射器/穿刺器械 ODM，出口为主", def:false},
      {name:"南华生物", code:"000504", seg:"创新药", note:"干细胞存储与生物医药", def:false},
      {name:"舒泰神", code:"300204", seg:"创新药", note:"生物创新药（注射用鼠神经生长因子/苏肽生），在研单抗与基因治疗", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"万泽股份", code:"000534", seg:"疫苗/生物制品", note:"原「一年涨停≥10次」池 · 行业 生物制品 · 近一年涨停 11 次（末日 2026-06-18）· 流通 101.3 亿", def:false, board:"main"},
      {name:"贝瑞基因", code:"000710", seg:"CXO", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 医疗服务 · 机构1席 · 净买 -0.54亿（买 1.25亿 / 卖 1.79亿）· 当日 +3.54%（2026-10-12）", def:false, board:"main"},
      {name:"双鹭药业", code:"002038", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 10 次（末日 2026-08-21）· 流通 47.0 亿", def:false, board:"main"},
      {name:"ST万邦", code:"002082", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 21 次（末日 2026-10-09）· 流通 73.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"澳洋健康", code:"002172", seg:"CXO", note:"原「一年涨停≥10次」池 · 行业 医疗服务 · 近一年涨停 13 次（末日 2026-10-13）· 流通 45.3 亿", def:false, board:"main"},
      {name:"创新医疗", code:"002173", seg:"CXO", note:"原「一年涨停≥10次」池 · 行业 医疗服务 · 近一年涨停 12 次（末日 2026-08-04）· 流通 70.3 亿", def:false, board:"main"},
      {name:"众生药业", code:"002317", seg:"中药", note:"原「一年涨停≥10次」池 · 行业 中药Ⅱ · 近一年涨停 10 次（末日 2026-10-09）· 流通 195.8 亿", def:false, board:"main"},
      {name:"亚太药业", code:"002370", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 10 次（末日 2026-08-10）· 流通 38.1 亿", def:false, board:"main"},
      {name:"九安医疗", code:"002432", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医疗器械 · 近一年涨停 18 次（末日 2026-07-31）· 流通 266.8 亿", def:false, board:"main"},
      {name:"*ST未名", code:"002581", seg:"疫苗/生物制品", note:"原「一年涨停≥10次」池 · 行业 生物制品 · 近一年涨停 17 次（末日 2026-09-03）· 流通 20.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"瑞康医药", code:"002589", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医药商业 · 近一年涨停 13 次（末日 2026-09-21）· 流通 44.5 亿", def:false, board:"main"},
      {name:"鹭燕医药", code:"002788", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医药商业 · 近一年涨停 12 次（末日 2026-04-15）· 流通 40.3 亿", def:false, board:"main"},
      {name:"哈三联", code:"002900", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 11 次（末日 2026-09-21）· 流通 24.3 亿", def:false, board:"main"},
      {name:"昂利康", code:"002940", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 13 次（末日 2026-08-20）· 流通 40.8 亿", def:false, board:"main"},
      {name:"莱美药业", code:"300006", seg:"创新药", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制药 · 涨停 · 封单 0.67亿 · 成交 13.34亿 · +19.93%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"开开实业", code:"600272", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医药商业 · 近一年涨停 12 次（末日 2026-09-01）· 流通 23.5 亿", def:false, board:"main"},
      {name:"津药药业", code:"600488", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 21 次（末日 2026-09-29）· 流通 67.3 亿", def:false, board:"main"},
      {name:"联环药业", code:"600513", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 11 次（末日 2026-10-08）· 流通 43.2 亿", def:false, board:"main"},
      {name:"哈药股份", code:"600664", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 14 次（末日 2026-09-22）· 流通 165.2 亿", def:false, board:"main"},
      {name:"百花医药", code:"600721", seg:"CXO", note:"原「一年涨停≥10次」池 · 行业 医疗服务 · 近一年涨停 17 次（末日 2026-09-22）· 流通 44.7 亿", def:false, board:"main"},
      {name:"华北制药", code:"600812", seg:"创新药", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制药 · 3连板 · 封单 1.44亿 · 成交 10.02亿 · +9.95%（2026-10-12）", def:false, board:"main"},
      {name:"人民同泰", code:"600829", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医药商业 · 近一年涨停 14 次（末日 2026-08-25）· 流通 54.9 亿", def:false, board:"main"},
      {name:"海欣股份", code:"600851", seg:"创新药", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制药 · 涨停 · 封单 0.37亿 · 成交 2.60亿 · +9.97%（2026-10-12）", def:false, board:"main"},
      {name:"合富中国", code:"603122", seg:"CXO", note:"原「一年涨停≥10次」池 · 行业 医疗服务 · 近一年涨停 24 次（末日 2026-09-24）· 流通 53.5 亿", def:false, board:"main"},
      {name:"济民健康", code:"603222", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医疗器械 · 近一年涨停 10 次（末日 2026-09-23）· 流通 43.1 亿", def:false, board:"main"},
      {name:"美诺华", code:"603538", seg:"创新药", note:"原「一年涨停≥10次」池 · 行业 化学制药 · 近一年涨停 17 次（末日 2026-09-30）· 流通 85.7 亿", def:false, board:"main"},
      {name:"塞力医疗", code:"603716", seg:"医疗器械", note:"原「一年涨停≥10次」池 · 行业 医药商业 · 近一年涨停 10 次（末日 2026-08-20）· 流通 35.5 亿", def:false, board:"main"},
      {name:"金迪克", code:"688670", seg:"疫苗/生物制品", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 生物制品 · 机构1席 · 净买 -0.01亿（买 0.00亿 / 卖 0.01亿）· 当日 -19.98%（2026-10-12）", def:false, board:"star"},
      {name:"百奥赛图", code:"688796", seg:"CXO", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 医疗服务 · 机构1席 · 净买 -1.84亿（买 0.26亿 / 卖 2.10亿）· 当日 -17.76%（2026-10-12）", def:false, board:"star"}
    ,
      {name:"福瑞医科", code:"300049", seg:"医疗器械", note:"涨停 · 封单0.84亿 · 成交9.93亿 · +20.00% · 东财行业 医疗器械（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"万邦医药", code:"301520", seg:"CXO", note:"龙虎榜净买0.04亿（买0.71亿/卖0.67亿） · 当日+2.57% · 东财行业 医疗服务（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"奥精医疗", code:"688613", seg:"医疗器械", note:"龙虎榜净买-0.05亿（买0.39亿/卖0.44亿） · 当日-6.51% · 东财行业 医疗器械（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"star", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"桂林三金", code:"002275", seg:"中药", note:"炸板 · 成交12.91亿 · +3.64% · 炸板2次 · 东财行业 中药Ⅱ（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"盘龙药业", code:"002864", seg:"中药", note:"涨停 · 封单0.63亿 · 成交1.67亿 · +10.00% · 东财行业 中药Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 锂电产业链（2026-08 新增：碳酸锂涨价+中报业绩+储能政策三重催化） ============
  lithium: {
    label: "🔋 锂电产业链",
    segOrder: ["锂矿/锂盐", "电池", "正极材料", "负极材料", "电解液/隔膜", "结构件/设备", "固态电池", "集流体/回收"],
    stocks: [
      // —— 默认 25 只 ——
      {name:"天齐锂业", code:"002466", seg:"锂矿/锂盐", note:"锂资源龙头(格林布什矿)，26Q1 净利 18.76 亿(+近17倍)；碳酸锂 15.8 万/吨直接受益", def:true},
      {name:"赣锋锂业", code:"002460", seg:"锂矿/锂盐", note:"锂盐+锂矿一体化龙头，固态电池+锂电回收布局", def:true},
      {name:"盐湖股份", code:"000792", seg:"锂矿/锂盐", note:"盐湖提锂龙头(察尔汗)，低成本碳酸锂+钾肥双主业", def:true},
      {name:"永兴材料", code:"002756", seg:"锂矿/锂盐", note:"云母提锂成本领先，碳酸锂涨价业绩弹性大", def:true},
      {name:"中矿资源", code:"002738", seg:"锂矿/锂盐", note:"Bikita 锂矿自给率高，锂盐产能扩张", def:true},
      {name:"融捷股份", code:"002192", seg:"锂矿/锂盐", note:"甲基卡锂辉石矿，涨价弹性标的(近期盘中逼近涨停)", def:true},
      {name:"宁德时代", code:"300750", seg:"电池", note:"动力电池全球龙头，26Q1 净利 207 亿；Q2 符合预期+大手笔回购彰显信心", def:true},
      {name:"亿纬锂能", code:"300014", seg:"电池", note:"动力+储能双轮，26Q1 净利 14.46 亿(+31.35%)，大圆柱(46系)放量", def:true},
      {name:"国轩高科", code:"002074", seg:"电池", note:"大众入股，LFP 电池+固态电池中试", def:true},
      {name:"欣旺达", code:"300207", seg:"电池", note:"消费电池全球前三+动力/储能放量", def:true},
      {name:"湖南裕能", code:"301358", seg:"正极材料", note:"磷酸铁锂正极全球龙头，绑定宁德/比亚迪", def:true},
      {name:"当升科技", code:"300073", seg:"正极材料", note:"三元正极龙头+固态电解质卡位", def:true},
      {name:"德方纳米", code:"300769", seg:"正极材料", note:"磷酸铁锂(液相法)+锰铁锂差异化", def:true},
      {name:"丰元股份", code:"002805", seg:"正极材料", note:"磷酸铁锂+三元正极（原固态链移入：无固态业务，归类到正极材料）", def:false},
      {name:"璞泰来", code:"603659", seg:"负极材料", note:"负极+涂覆隔膜龙头，海外客户占比高", def:true},
      {name:"杉杉股份", code:"600884", seg:"负极材料", note:"人造石墨负极+偏光片双主业", def:true},
      {name:"中科电气", code:"300035", seg:"负极材料", note:"负极材料，快充负极放量", def:true},
      {name:"天赐材料", code:"002709", seg:"电解液/隔膜", note:"电解液一体化龙头，六氟磷酸锂自供", def:true},
      {name:"新宙邦", code:"300037", seg:"电解液/隔膜", note:"电解液+氟化工双轮，海外产能布局", def:true},
      {name:"恩捷股份", code:"002812", seg:"电解液/隔膜", note:"湿法隔膜全球龙头，26Q1 净利 2.6 亿(+901.7%)", def:true},
      {name:"星源材质", code:"300568", seg:"电解液/隔膜", note:"干法+湿法隔膜，海外占比提升", def:true},
      {name:"科达利", code:"002850", seg:"结构件/设备", note:"电池精密结构件全球龙头(壳体/盖板)", def:true},
      {name:"先导智能", code:"300450", seg:"结构件/设备", note:"锂电设备全球龙头，海外订单(北美/欧洲)放量", def:true},
      {name:"三祥新材", code:"603663", seg:"固态电池", note:"氧化锆龙头，锆基固态电解质材料", def:true},
      {name:"上海洗霸", code:"603200", seg:"固态电池", note:"硫化锂/固态电解质中试突破", def:true},
      {name:"瑞泰新材", code:"301238", seg:"固态电池", note:"电解液+固态电解质(双三氟甲基磺酰亚胺锂)", def:true},
      // —— 备选池 ——
      {name:"江特电机", code:"002176", seg:"锂矿/锂盐", note:"锂云母提锂，弹性大但成本偏高", def:false},
      {name:"藏格矿业", code:"000408", seg:"锂矿/锂盐", note:"盐湖提锂+钾肥，低成本", def:false},
      {name:"雅化集团", code:"002497", seg:"锂矿/锂盐", note:"锂盐产能扩张，绑定特斯拉", def:false},
      {name:"盛新锂能", code:"002240", seg:"锂矿/锂盐", note:"锂盐+锂矿(萨比星矿)", def:false},
      {name:"鹏辉能源", code:"300438", seg:"电池", note:"储能电池弹性标的", def:false},
      {name:"ST南都", code:"300068", seg:"电池", note:"储能系统集成+铅锂回收；股性19.3[高弹性]", def:true},
      {name:"龙蟠科技", code:"603906", seg:"正极材料", note:"常州锂源磷酸铁锂+润滑油双主业", def:false},
      {name:"翔丰华", code:"300890", seg:"负极材料", note:"负极材料+硅碳负极布局", def:false},
      {name:"多氟多", code:"002407", seg:"电解液/隔膜", note:"六氟磷酸锂龙头+钠电布局", def:false},
      {name:"石大胜华", code:"603026", seg:"电解液/隔膜", note:"电解液溶剂(碳酸酯)龙头", def:false},
      {name:"赢合科技", code:"300457", seg:"结构件/设备", note:"锂电设备(涂布/卷绕)", def:false},
      {name:"震裕科技", code:"300953", seg:"结构件/设备", note:"电池结构件(壳体/盖板)放量", def:false},
      {name:"金龙羽", code:"002882", seg:"固态电池", note:"固态电池(清陶系)中试线；股性20.7[高弹性]", def:true},
      // —— 2026-08 补缺：回收/铜箔/整车联动 ——
      {name:"比亚迪", code:"002594", seg:"电池", note:"刀片电池+整车龙头，动力电池装机全球前三", def:true},
      {name:"格林美", code:"002340", seg:"集流体/回收", note:"三元前驱体全球龙头+锂电回收闭环", def:true},
      {name:"诺德股份", code:"600110", seg:"集流体/回收", note:"锂电铜箔/集流体龙头", def:true},
      {name:"道氏技术", code:"300409", seg:"集流体/回收", note:"铜箔+锂电回收+前驱体，弹性标的", def:true},
      {name:"铜冠铜箔", code:"301217", seg:"集流体/回收", note:"铜陵有色旗下，标准/锂电/高频高速铜箔(AI服务器PCB/CCL材料)，高频高速铜箔供不应求、2025扭亏、26H1净利+514%", def:true},
      // —— 科创板补缺（需交易权限） ——
      {name:"容百科技", code:"688005", seg:"正极材料", note:"三元正极材料龙头，高镍/钠电布局(科创板)", def:true},
      {name:"派能科技", code:"688063", seg:"电池", note:"户用储能电池龙头(科创板)", def:false},
      {name:"珠海冠宇", code:"688772", seg:"电池", note:"消费锂电池龙头，动力/储能延伸(科创板)", def:false},
      {name:"孚能科技", code:"688567", seg:"电池", note:"软包动力电池(科创板)", def:false},
      {name:"天奈科技", code:"688116", seg:"正极材料", note:"碳纳米管导电剂龙头(科创板)", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"滨海能源", code:"000695", seg:"电池", note:"原「一年涨停≥10次」池 · 行业 电池 · 近一年涨停 11 次（末日 2026-08-25）· 流通 27.4 亿", def:false, board:"main"},
      {name:"紫竹高科", code:"002058", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 机构1席 · 净买 -0.14亿（买 0.27亿 / 卖 0.41亿）· 当日 +3.52%（2026-10-12）", def:false, board:"main"},
      {name:"ST天际", code:"002759", seg:"电池", note:"原「一年涨停≥10次」池 · 行业 电池 · 近一年涨停 20 次（末日 2026-08-06）· 流通 61.3 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"尚水智能", code:"301513", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 机构1席 · 净买 0.10亿（买 0.19亿 / 卖 0.09亿）· 当日 -6.36%（2026-10-12）", def:false, board:"main"},
      {name:"维科技术", code:"600152", seg:"电池", note:"原「一年涨停≥10次」池 · 行业 电池 · 近一年涨停 14 次（末日 2026-09-29）· 流通 43.4 亿", def:false, board:"main"},
      {name:"时代万恒", code:"600241", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 6连板 · 封单 0.31亿 · 成交 11.99亿 · +10.03%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"安孚科技", code:"603031", seg:"电池", note:"原「一年涨停≥10次」池 · 行业 电池 · 近一年涨停 10 次（末日 2026-07-31）· 流通 104.1 亿", def:false, board:"main"},
      {name:"德新科技", code:"603032", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 涨停 · 封单 0.07亿 · 成交 6.54亿 · +10.02%（2026-10-12）", def:false, board:"main"},
      {name:"永杉锂业", code:"603399", seg:"锂矿/锂盐", note:"原「一年涨停≥10次」池 · 行业 能源金属 · 近一年涨停 10 次（末日 2026-07-29）· 流通 64.9 亿", def:false, board:"main"},
      {name:"力王股份", code:"920627", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 机构1席 · 净买 0.05亿（买 0.10亿 / 卖 0.04亿）· 当日 -4.88%（2026-10-12）", def:false, board:"bj"},
      {name:"武汉蓝电", code:"920779", seg:"电池", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电池 · 机构1席 · 净买 0.02亿（买 0.08亿 / 卖 0.06亿）· 当日 -10.51%（2026-10-12）", def:false, board:"bj"}
    ]
  },
  // ============ 半导体设备/材料（2026-08 新增：中报业绩爆发+国产替代主线，与存储产业链互补） ============
  semi: {
    label: "🔬 半导体制造/设备/材料",
    segOrder: ["晶圆制造/代工", "设备-平台/核心", "设备-量测/测试", "材料-前驱体/光刻胶", "材料-CMP/靶材/硅片", "特气/石英/零部件"],
    stocks: [
      // —— 晶圆制造/代工（科创板，需交易权限；中芯国际为绝对龙头） ——
      {name:"中芯国际", code:"688981", seg:"晶圆制造/代工", note:"晶圆代工绝对龙头，国产先进/成熟制程主力(科创板)", def:true},
      {name:"华虹宏力", code:"688347", seg:"晶圆制造/代工", note:"特色工艺代工龙头(功率/模拟/嵌入式存储)，8/12 英寸双平台(科创板)", def:true},
      {name:"晶合集成", code:"688249", seg:"晶圆制造/代工", note:"显示驱动/模拟芯片代工，产能爬坡(科创板)", def:false},
      {name:"芯联集成", code:"688469", seg:"晶圆制造/代工", note:"功率半导体/MEMS 代工，车规 IGBT(科创板)", def:false},
      {name:"燕东微", code:"688172", seg:"晶圆制造/代工", note:"功率/模拟半导体制造(IDM+代工)(科创板)", def:false},
      // —— 默认 22 只（全部主板/创业板可交易） ——
      {name:"北方华创", code:"002371", seg:"设备-平台/核心", note:"平台型设备龙头(刻蚀/薄膜/清洗/炉管)，国产替代核心；2025 增收不增利(研发大增)", def:true},
      {name:"长川科技", code:"300604", seg:"设备-量测/测试", note:"测试机/分选机/探针台龙头，H1 预告 9~10 亿；PE 约 124 倍偏高", def:true},
      {name:"精测电子", code:"300567", seg:"设备-量测/测试", note:"量测/检测设备龙头，存储与显示检测双轮", def:true},
      {name:"晶盛机电", code:"300316", seg:"设备-量测/测试", note:"硅片长晶/加工设备龙头；光伏周期下行、半导体/碳化硅蓄势", def:true},
      {name:"先导基电", code:"600641", seg:"设备-量测/测试", note:"离子注入机+铋材料，2025 转亏、H1 预盈 1.6~2.3 亿（原「万业企业」，2025-11-12 更名）", def:true},
      {name:"至纯科技", code:"603690", seg:"设备-量测/测试", note:"高纯工艺+清洗设备；⚠️2025 计提减值净亏 7.77 亿，H1 预亏 2.6~3.8 亿", def:true},
      {name:"赛腾股份", code:"603283", seg:"设备-量测/测试", note:"消费电子/半导体检测量测设备，毛利率升至 45%；拟 10 转 3", def:true},
      {name:"汉钟精机", code:"002158", seg:"设备-量测/测试", note:"真空泵核心部件，制冷+半导体真空泵+液冷温控三线", def:true},
      {name:"雅克科技", code:"002409", seg:"材料-前驱体/光刻胶", note:"前驱体龙头，HBM/存储扩产受益；绑定海力士/三星/长鑫/长存", def:true},
      {name:"南大光电", code:"300346", seg:"材料-前驱体/光刻胶", note:"电子特气+先进前驱体龙头，Q1 净利+29.97%、环比+554%", def:true},
      {name:"彤程新材", code:"603650", seg:"材料-前驱体/光刻胶", note:"ArF/KrF 光刻胶国产龙头，ArF 收入+800%；拟 H 股上市", def:true},
      {name:"上海新阳", code:"300236", seg:"材料-前驱体/光刻胶", note:"电镀液/清洗液/光刻胶平台，AI 与存储扩产受益，Q1 净利+102.59%", def:true},
      {name:"晶瑞电材", code:"300655", seg:"材料-前驱体/光刻胶", note:"光刻胶/湿电子化学品；2025 扭亏(+183%)但扣非仅 0.52 亿，质量存疑", def:true},
      {name:"鼎龙股份", code:"300054", seg:"材料-CMP/靶材/硅片", note:"CMP 抛光垫/抛光液龙头，材料占比 57%", def:true},
      {name:"江丰电子", code:"300666", seg:"材料-CMP/靶材/硅片", note:"溅射靶材全球份额提升，靶材+零部件双轮", def:true},
      {name:"有研新材", code:"600206", seg:"材料-CMP/靶材/硅片", note:"靶材/高纯金属龙头，Q1 营收+60.7%；经营现金流为负", def:true},
      {name:"江化微", code:"603078", seg:"材料-CMP/靶材/硅片", note:"湿电子化学品(存储清洗/刻蚀液)，毛利率 27.4% 创新高", def:true},
      {name:"菲利华", code:"300395", seg:"特气/石英/零部件", note:"石英玻璃/石英材料龙头，半导体石英部件", def:true},
      {name:"石英股份", code:"603688", seg:"特气/石英/零部件", note:"高纯石英砂/石英材料龙头", def:true},
      {name:"新莱应材", code:"300260", seg:"特气/石英/零部件", note:"真空腔体/管阀，半导体设备核心零部件", def:true},
      {name:"凯美特气", code:"002549", seg:"特气/石英/零部件", note:"特种气体(电子气/稀有气体)", def:true},
      {name:"飞凯材料", code:"300398", seg:"特气/石英/零部件", note:"紫外固化+半导体材料平台", def:true},
      // —— 备选池（可交易） ——
      {name:"快克智能", code:"603203", seg:"设备-量测/测试", note:"精密焊接/固晶机，封装设备", def:false},
      {name:"大族激光", code:"002008", seg:"设备-平台/核心", note:"激光装备龙头+泛半导体设备；股性17.4[高弹性]", def:true},
      {name:"矩子科技", code:"300802", seg:"设备-量测/测试", note:"机器视觉检测设备；股性22[高弹性]", def:true},
      {name:"立昂微", code:"605358", seg:"材料-CMP/靶材/硅片", note:"重掺硅片+功率器件", def:false},
      {name:"TCL中环", code:"002129", seg:"材料-CMP/靶材/硅片", note:"光伏硅片+半导体硅片双主业", def:false},
      {name:"中晶科技", code:"003026", seg:"材料-CMP/靶材/硅片", note:"半导体硅材料", def:false},
      {name:"昊华科技", code:"600378", seg:"特气/石英/零部件", note:"含氟特气+电子气体平台；股性16.4[高弹性]", def:true},
      {name:"和远气体", code:"002971", seg:"特气/石英/零部件", note:"工业/电子气体；股性18.1[高弹性]", def:true},
      {name:"侨源股份", code:"301286", seg:"特气/石英/零部件", note:"工业气体/电子气", def:false},
      {name:"阿石创", code:"300706", seg:"材料-CMP/靶材/硅片", note:"溅射靶材", def:false},
      // —— 备选池（科创板龙头，是否显示由看板里「按用户隔离」的科创板开关决定） ——
      {name:"中微公司", code:"688012", seg:"设备-平台/核心", note:"刻蚀龙头 CCP/ICP，H1 净利+300%(科创板)", def:false},
      {name:"拓荆科技", code:"688072", seg:"设备-平台/核心", note:"PECVD/ALD/混合键合，H1 净利+1324%(科创板)", def:false},
      {name:"华海清科", code:"688120", seg:"设备-平台/核心", note:"CMP 设备龙头(科创板)", def:false},
      {name:"盛美上海", code:"688082", seg:"设备-平台/核心", note:"清洗设备龙头+平台化扩张(科创板)", def:false},
      {name:"精智达", code:"688627", seg:"设备-量测/测试", note:"存储测试设备(DRAM/NAND 测试机/探针台)稀缺标的(科创板)", def:false},
      {name:"华峰测控", code:"688200", seg:"设备-量测/测试", note:"模拟测试机龙头(科创板)", def:false},
      {name:"中科飞测", code:"688361", seg:"设备-量测/测试", note:"量测检测设备(科创板)", def:false},
      {name:"芯源微", code:"688037", seg:"设备-量测/测试", note:"涂胶显影设备(科创板)", def:false},
      {name:"中微半导", code:"688380", seg:"设备-平台/核心", note:"MCU/触控芯片设计；2026 起切入 NOR FLASH 利基存储（原「华卓精科」，代码 688380 实为中微半导；华卓精科仍在 IPO 辅导、尚无代码）", def:false},
      {name:"安集科技", code:"688019", seg:"材料-CMP/靶材/硅片", note:"CMP 抛光液国产替代龙头(科创板)", def:false},
      {name:"沪硅产业", code:"688126", seg:"材料-CMP/靶材/硅片", note:"大硅片龙头；2025 亏损 15 亿，扩产前置(科创板)", def:false},
      {name:"联瑞新材", code:"688300", seg:"材料-CMP/靶材/硅片", note:"球形硅微粉，HBM 先进封装受益(科创板)", def:false},
      {name:"华特气体", code:"688268", seg:"特气/石英/零部件", note:"电子特气龙头(科创板)", def:false},
      {name:"金宏气体", code:"688106", seg:"特气/石英/零部件", note:"工业+电子特气(科创板)", def:false},
      {name:"神工股份", code:"688233", seg:"特气/石英/零部件", note:"硅零部件+硅材料，刻蚀机配套(科创板)", def:false},
      {name:"华海诚科", code:"688535", seg:"特气/石英/零部件", note:"环氧塑封料，先进封装材料(科创板)", def:false},
      {name:"富创精密", code:"688409", seg:"特气/石英/零部件", note:"半导体设备精密零部件(科创板)", def:false},
      {name:"正帆科技", code:"688596", seg:"特气/石英/零部件", note:"工艺介质系统/电子材料(科创板)", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"天通股份", code:"600330", seg:"材料-前驱体/光刻胶", note:"原「一年涨停≥10次」池 · 行业 电子化学品Ⅱ · 近一年涨停 27 次（末日 2026-09-14）· 流通 288.4 亿", def:false, board:"main"},
      {name:"宏昌电子", code:"603002", seg:"材料-前驱体/光刻胶", note:"原「一年涨停≥10次」池 · 行业 电子化学品Ⅱ · 近一年涨停 12 次（末日 2026-08-27）· 流通 188.8 亿", def:false, board:"main"}
    ]
  },
  // ============ 光伏产业链（2026-08 新增：十五五新型电力系统 28 亿千瓦风光装机 + 产能出清反转预期） ============
  solar: {
    label: "☀️ 光伏产业链",
    segOrder: ["硅料/硅片", "电池/组件", "逆变器/设备", "制造设备", "辅材/电站"],
    stocks: [
      // —— 默认 20 只（全部可交易） ——
      {name:"通威股份", code:"600438", seg:"硅料/硅片", note:"硅料+电池双龙头，N 型硅料成本领先", def:true},
      {name:"TCL中环", code:"002129", seg:"硅料/硅片", note:"光伏硅片+半导体硅片双主业", def:true},
      {name:"双良节能", code:"600481", seg:"硅料/硅片", note:"硅片+还原炉设备+电解槽", def:true},
      {name:"特变电工", code:"600089", seg:"硅料/硅片", note:"多晶硅(新特能源)+变压器，新能源装备央企", def:true},
      {name:"隆基绿能", code:"601012", seg:"电池/组件", note:"一体化组件龙头，BC 技术路线", def:true},
      {name:"晶澳科技", code:"002459", seg:"电池/组件", note:"一体化组件，N 型 TOPCon", def:true},
      {name:"东方日升", code:"300118", seg:"电池/组件", note:"组件+异质结(HJT)布局", def:true},
      {name:"爱旭股份", code:"600732", seg:"电池/组件", note:"ABC 电池组件，N 型新势力", def:true},
      {name:"横店东磁", code:"002056", seg:"电池/组件", note:"组件+磁材双主业，盈利稳健", def:true},
      {name:"协鑫集成", code:"002506", seg:"电池/组件", note:"BC 组件海外批量出货；德国 100MW+华电 68 亿订单；⚠️H1 预亏 3.2~4.5 亿(BC 转型期)", def:true},
      {name:"阳光电源", code:"300274", seg:"逆变器/设备", note:"逆变器+储能全球龙头", def:true},
      {name:"锦浪科技", code:"300763", seg:"逆变器/设备", note:"组串逆变器出口龙头", def:true},
      {name:"德业股份", code:"605117", seg:"逆变器/设备", note:"逆变器+热交换器，微型逆变器出口", def:true},
      {name:"上能电气", code:"300827", seg:"逆变器/设备", note:"大功率逆变器+储能变流器", def:true},
      {name:"捷佳伟创", code:"300724", seg:"制造设备", note:"电池片设备龙头(TOPCon/HJT)", def:true},
      {name:"迈为股份", code:"300751", seg:"制造设备", note:"HJT 整线设备龙头", def:true},
      {name:"帝尔激光", code:"300776", seg:"制造设备", note:"光伏激光设备(SE/修复)", def:true},
      {name:"福斯特", code:"603806", seg:"辅材/电站", note:"光伏胶膜全球龙头", def:true},
      {name:"福莱特", code:"601865", seg:"辅材/电站", note:"光伏玻璃双寡头之一", def:true},
      {name:"正泰电器", code:"601877", seg:"辅材/电站", note:"户用光伏+低压电器", def:true},
      {name:"太阳能", code:"000591", seg:"辅材/电站", note:"光伏电站运营央企", def:true},
      // —— 备选池 ——
      {name:"钧达股份", code:"002865", seg:"电池/组件", note:"TOPCon 电池新势力", def:false},
      {name:"金辰股份", code:"603396", seg:"制造设备", note:"组件设备/HJT 设备", def:false},
      {name:"赛伍技术", code:"603212", seg:"辅材/电站", note:"光伏胶膜/背板", def:false},
      {name:"中来股份", code:"300393", seg:"辅材/电站", note:"背板+TOPCon 电池", def:false},
      {name:"晶科科技", code:"601778", seg:"辅材/电站", note:"光伏电站运营", def:false},
      {name:"京运通", code:"601908", seg:"辅材/电站", note:"硅片+电站+设备", def:false},
      // —— 2026-09 补充：光伏小盘弹性标的 ——
      {name:"金刚光伏", code:"300093", seg:"电池/组件", note:"异质结(HJT)电池[弹性]，小市值高波动", def:true},
      {name:"帝科股份", code:"300842", seg:"辅材/电站", note:"光伏银浆龙头[弹性]，N 型浆料放量", def:true},
      {name:"*ST亿晶", code:"600537", seg:"电池/组件", note:"组件小盘[弹性]", def:true},
      {name:"意华股份", code:"002897", seg:"辅材/电站", note:"光伏支架+高速连接器[弹性]", def:false},
      {name:"清源股份", code:"603628", seg:"辅材/电站", note:"光伏支架小盘[弹性]", def:false},
      {name:"拓日新能", code:"002218", seg:"辅材/电站", note:"光伏组件+电站小盘", def:false},
      {name:"大全能源", code:"688303", seg:"硅料/硅片", note:"硅料龙头(科创板)", def:false},
      {name:"天合光能", code:"688599", seg:"电池/组件", note:"一体化组件龙头(科创板)", def:false},
      {name:"晶科能源", code:"688223", seg:"电池/组件", note:"组件出货全球第一(科创板)", def:false},
      {name:"固德威", code:"688390", seg:"逆变器/设备", note:"户储逆变器(科创板)", def:false},
      {name:"奥特维", code:"688516", seg:"逆变器/设备", note:"串焊机/组件设备龙头(科创板)", def:false},
      // —— 2026-10-12 用户点名「补充光伏储能相关的标的股」：光伏补缺 20 条（全部池外，逐只用腾讯实时行情核实过代码↔简称/流通市值/非ST） ——
      // ⚠ 口径：流通市值 ≥30 亿 标 def:true；<30 亿 标 def:false 并在 note 里写明流通市值（与既有补池 hygiene 一致）
      {name:"中信博", code:"688408", seg:"辅材/电站", note:"光伏支架全球出货龙头（流通 49.8 亿）", def:true},
      {name:"阿特斯", code:"688472", seg:"电池/组件", note:"组件龙头+储能系统/海外电站（流通 307.5 亿，科创板）", def:true},
      {name:"昱能科技", code:"688348", seg:"逆变器/设备", note:"微型逆变器（流通 48.5 亿，科创板）", def:true},
      {name:"禾迈股份", code:"688032", seg:"逆变器/设备", note:"微型逆变器+储能（流通 85.4 亿，科创板）", def:true},
      {name:"艾罗能源", code:"688717", seg:"逆变器/设备", note:"户储逆变器+储能电池（流通 40.3 亿，科创板）", def:true},
      {name:"罗博特科", code:"300757", seg:"制造设备", note:"光伏电池片自动化设备（流通 782.9 亿）", def:true},
      {name:"微导纳米", code:"688147", seg:"制造设备", note:"ALD/薄膜沉积设备（TOPCon/钙钛矿，流通 416.0 亿，科创板）", def:true},
      {name:"高测股份", code:"688556", seg:"制造设备", note:"金刚线切片设备+耗材（流通 58.2 亿，科创板）", def:true},
      {name:"美畅股份", code:"300861", seg:"制造设备", note:"金刚线龙头（流通 61.7 亿）", def:true},
      {name:"通灵股份", code:"301168", seg:"辅材/电站", note:"光伏接线盒（流通 39.9 亿）", def:true},
      {name:"海优新材", code:"688680", seg:"辅材/电站", note:"光伏胶膜（流通 35.7 亿，科创板）", def:true},
      {name:"欧晶科技", code:"001269", seg:"辅材/电站", note:"石英坩埚（流通 36.6 亿）", def:true},
      {name:"聚和材料", code:"688503", seg:"辅材/电站", note:"光伏正银浆（流通 153.8 亿，科创板）", def:true},
      {name:"宇邦新材", code:"301266", seg:"辅材/电站", note:"光伏焊带（流通 32.3 亿）", def:true},
      {name:"亚玛顿", code:"002623", seg:"辅材/电站", note:"光伏玻璃/减反膜（流通 33.7 亿）", def:true},
      {name:"金晶科技", code:"600586", seg:"辅材/电站", note:"TCO 玻璃/光伏玻璃（流通 55.8 亿）", def:true},
      {name:"芯能科技", code:"603105", seg:"辅材/电站", note:"分布式光伏运营（流通 44.7 亿）", def:true},
      {name:"首航新能", code:"301658", seg:"逆变器/设备", note:"逆变器+储能系统（流通 26.4 亿 <30 亿 ⇒ 备选；2026-10-12 涨停 +20.0%）", def:false},
      {name:"快可电子", code:"301278", seg:"辅材/电站", note:"光伏接线盒/连接器（流通 16.4 亿 <30 亿 ⇒ 备选）", def:false},
      {name:"鑫铂股份", code:"003038", seg:"辅材/电站", note:"光伏铝边框（流通 17.0 亿 <30 亿 ⇒ 备选）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"ST京机", code:"000821", seg:"制造设备", note:"原「一年涨停≥10次」池 · 行业 光伏设备 · 近一年涨停 12 次（末日 2026-07-03）· 流通 42.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"正泰电源", code:"002150", seg:"制造设备", note:"原「一年涨停≥10次」池 · 行业 光伏设备 · 近一年涨停 17 次（末日 2026-05-19）· 流通 68.9 亿", def:false, board:"main"},
      {name:"贝特利", code:"301697", seg:"制造设备", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 光伏设备 · 机构1席 · 净买 -0.32亿（买 0.29亿 / 卖 0.62亿）· 当日 -4.25%（2026-10-12）", def:false, board:"main"},
      {name:"*ST沐邦", code:"603398", seg:"制造设备", note:"原「一年涨停≥10次」池 · 行业 光伏设备 · 近一年涨停 35 次（末日 2026-10-09）· 流通 35.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"国晟科技", code:"603778", seg:"制造设备", note:"原「一年涨停≥10次」池 · 行业 光伏设备 · 近一年涨停 38 次（末日 2026-09-02）· 流通 52.0 亿", def:false, board:"main"}
    ,
      {name:"弘元绿能", code:"603185", seg:"制造设备", note:"涨停 · 封单0.74亿 · 成交1.92亿 · +10.02% · 东财行业 光伏设备（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"永臻股份", code:"603381", seg:"制造设备", note:"龙虎榜净买0.49亿（买0.96亿/卖0.47亿） · 当日+10.03% · 东财行业 光伏设备（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"时创能源", code:"688429", seg:"制造设备", note:"龙虎榜净买-0.32亿（买0.14亿/卖0.46亿） · 当日+15.62% · 东财行业 光伏设备（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"star", auto:"chainfill", added:"2026-11-09"},
      {name:"酉立智能", code:"920007", seg:"制造设备", note:"龙虎榜净买-0.27亿（买0.35亿/卖0.62亿） · 当日+7.19% · 东财行业 光伏设备（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"bj", auto:"chainfill", added:"2026-11-09"},
      {name:"艾能聚", code:"920770", seg:"制造设备", note:"龙虎榜净买0.09亿（买0.54亿/卖0.45亿） · 当日-3.08% · 东财行业 光伏设备（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"bj", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"安彩高科", code:"600207", seg:"制造设备", note:"炸板 · 成交6.07亿 · +5.33% · 炸板3次 · 东财行业 光伏设备（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 储能（2026-10-12 用户点名「补充光伏储能相关的标的股」新增；口径由用户拍板 = 新建独立链） ============
  ess: {
    label: "🔋 储能产业链",
    segOrder: ["电芯/电池", "PCS/系统集成", "户储/逆变器", "温控/配套", "材料/配套"],
    stocks: [
      // —— 电芯/电池 12 条 ——（5 条与 lithium/solid/monitor 跨链复用，7 条为净新增）
      {name:"宁德时代", code:"300750", seg:"电芯/电池", note:"储能电池全球出货第一（动力+储能双龙头，流通 12712.8 亿）", def:true},
      {name:"亿纬锂能", code:"300014", seg:"电芯/电池", note:"储能电池（大储/户储）出货领先（流通 1064.5 亿）", def:true},
      {name:"鹏辉能源", code:"300438", seg:"电芯/电池", note:"储能电芯（户储/大储，流通 198.8 亿）", def:true},
      {name:"派能科技", code:"688063", seg:"电芯/电池", note:"户储电池系统龙头（流通 103.2 亿，科创板）", def:true},
      {name:"国轩高科", code:"002074", seg:"电芯/电池", note:"储能电池（大众入股，流通 529.5 亿）", def:true},
      {name:"欣旺达", code:"300207", seg:"电芯/电池", note:"消费+储能电池（储能电芯/PACK，流通 343.5 亿）", def:true},
      {name:"骆驼股份", code:"601311", seg:"电芯/电池", note:"铅酸+锂电储能电池（流通 86.9 亿）", def:true},
      {name:"德赛电池", code:"000049", seg:"电芯/电池", note:"电池 PACK（储能/消费，流通 85.2 亿）", def:true},
      {name:"比亚迪", code:"002594", seg:"电芯/电池", note:"储能系统（刀片电池）；超大盘，弹性低作锚定（流通 2950.1 亿）", def:false},
      {name:"孚能科技", code:"688567", seg:"电芯/电池", note:"软包动力+储能电池（流通 119.9 亿，科创板）", def:false},
      {name:"圣阳股份", code:"002580", seg:"电芯/电池", note:"储能/通信电池（流通 89.9 亿；2026-10-09 上龙虎榜）", def:false},
      {name:"雄韬股份", code:"002733", seg:"电芯/电池", note:"燃料电池+储能布局（流通 78.3 亿）", def:false},
      // —— PCS/系统集成 9 条 ——（2 条跨链复用，7 条净新增）
      {name:"阳光电源", code:"300274", seg:"PCS/系统集成", note:"储能系统集成+PCS 全球龙头（流通 1307.3 亿）", def:true},
      {name:"科华数据", code:"002335", seg:"PCS/系统集成", note:"储能 PCS+数据中心（流通 186.1 亿）", def:true},
      {name:"盛弘股份", code:"300693", seg:"PCS/系统集成", note:"储能 PCS/充电桩（流通 94.0 亿）", def:true},
      {name:"南网科技", code:"688248", seg:"PCS/系统集成", note:"储能 EPC+调频（南网系，流通 289.2 亿，科创板）", def:true},
      {name:"金盘科技", code:"688676", seg:"PCS/系统集成", note:"储能+干式变压器（流通 275.6 亿，科创板）", def:true},
      {name:"四方股份", code:"601126", seg:"PCS/系统集成", note:"继保+储能（流通 279.4 亿）", def:true},
      {name:"禾望电气", code:"603063", seg:"PCS/系统集成", note:"风电变流器+储能 PCS（流通 115.9 亿）", def:true},
      {name:"新风光", code:"688663", seg:"PCS/系统集成", note:"SVG+储能 PCS（流通 102.1 亿，科创板）", def:true},
      {name:"中恒电气", code:"002364", seg:"PCS/系统集成", note:"电力电源+储能变流/充电桩（流通 169.1 亿）", def:true},
      // —— 户储/逆变器 5 条 ——（3 条跨链复用，2 条净新增）
      {name:"华宝新能", code:"301327", seg:"户储/逆变器", note:"便携储能（户外电源）龙头（流通 60.5 亿）", def:true},
      {name:"艾罗能源", code:"688717", seg:"户储/逆变器", note:"户储逆变器+储能电池（流通 40.3 亿，科创板）", def:true},
      {name:"锦浪科技", code:"300763", seg:"户储/逆变器", note:"组串逆变器+储能（流通 169.7 亿）", def:true},
      {name:"固德威", code:"688390", seg:"户储/逆变器", note:"户储逆变器（流通 135.0 亿，科创板）", def:false},
      {name:"科士达", code:"002518", seg:"户储/逆变器", note:"储能+数据中心（UPS 龙头，流通 177.2 亿）", def:false},
      // —— 温控/配套 4 条 ——（全部与 ai 链跨链复用）
      {name:"英维克", code:"002837", seg:"温控/配套", note:"储能温控/液冷（流通 554.4 亿）", def:true},
      {name:"同飞股份", code:"300990", seg:"温控/配套", note:"储能温控（流通 78.7 亿）", def:true},
      {name:"高澜股份", code:"300499", seg:"温控/配套", note:"储能液冷（流通 75.7 亿）", def:false},
      {name:"申菱环境", code:"301018", seg:"温控/配套", note:"数据中心/储能温控（流通 223.2 亿）", def:false},
      // —— 材料/配套 3 条 ——（1 条跨链复用，2 条净新增）
      {name:"拓邦股份", code:"002139", seg:"材料/配套", note:"BMS/储能控制（流通 103.3 亿）", def:true},
      {name:"传艺科技", code:"002866", seg:"材料/配套", note:"钠离子电池（储能路线，流通 35.2 亿）", def:true},
      {name:"科达利", code:"002850", seg:"材料/配套", note:"锂电/储能结构件龙头（流通 318.0 亿）", def:false}
    ]
  },
  // ============ 商业航天（2026-10-13 用户点名「先补充军工商业航天相关的股票」新增；口径沿用 2026-10-12 那张 = 新建独立链 + 往既有链补缺） ============
  /* ⚠ 取证（判据命令见 docs/roadmap.md 的 2026-10-13 节）：
   * ① 候选**逐条**用腾讯实时报价核实「代码↔公司」：`node archive/dev-out/_verify_space_cand.js`（41 条零漏返）；
   * ② 池内/池外与流通市值用 `node tools/pool_scan.js --pool-check <代码…>` 复核（本链 8 条跨链复用、23 条净新增）；
   * ③ `688270 臻镭科技` 接口返回 **ST臻镭** ⇒ **不收**（不往池里塞 ST）；`300046 台基股份` 是功率半导体、与商业航天无关 ⇒ 不收；
   * ④ 流通 <30 亿的标 `def:false` 并写明口径：688511 天微电子 26.3 · 002829 星网宇达 27.3 · 300719 安达维尔 21.3；
   * ⑤ 「航天系但主业弱关联」的两个（603698 航天工程＝粉煤气化、600151 航天机电＝光伏/汽零）**如实标 def:false**，不硬凑。 */
  space: {
    label: "🚀 商业航天",
    segOrder: ["火箭/动力/结构", "卫星制造/载荷", "地面/测控/终端", "卫星应用/运营", "材料/配套"],
    stocks: [
      // —— 火箭/动力/结构 9 条 ——（全部净新增）
      {name:"航天电器", code:"002025", seg:"火箭/动力/结构", note:"宇航级连接器/继电器（火箭与卫星通用配套，流通 263.6 亿）", def:true},
      {name:"航宇科技", code:"688239", seg:"火箭/动力/结构", note:"火箭/航空环形锻件（商业火箭供应链，流通 91.5 亿，科创板）", def:true},
      {name:"航天动力", code:"600343", seg:"火箭/动力/结构", note:"航天六院；液体火箭发动机泵/液压（流通 116.5 亿）", def:true},
      {name:"航天晨光", code:"600501", seg:"火箭/动力/结构", note:"航天科工；特种装备/波纹管（流通 62.3 亿）", def:true},
      {name:"成飞集成", code:"002190", seg:"火箭/动力/结构", note:"航空/航天结构件与模具（流通 84.4 亿）", def:true},
      {name:"爱乐达", code:"300696", seg:"火箭/动力/结构", note:"航空/航天零部件精密加工（流通 51.1 亿）", def:true},
      {name:"三角防务", code:"300775", seg:"火箭/动力/结构", note:"航空/航天模锻件（流通 103.0 亿）", def:true},
      {name:"航天工程", code:"603698", seg:"火箭/动力/结构", note:"航天六院；主业粉煤气化，航天关联弱（流通 105.0 亿 ⇒ def:false）", def:false},
      {name:"航天机电", code:"600151", seg:"火箭/动力/结构", note:"航天八院；主业光伏+汽车零部件，航天关联弱（流通 128.7 亿 ⇒ def:false）", def:false},
      // —— 卫星制造/载荷 8 条 ——（3 条跨链复用：国博电子/复旦微电/国光电气）
      {name:"振芯科技", code:"300101", seg:"卫星制造/载荷", note:"北斗终端+宇航级元器件（星载/弹载，流通 75.4 亿）", def:true},
      {name:"国博电子", code:"688375", seg:"卫星制造/载荷", note:"有源相控阵 T/R 组件（星载/弹载；★跨链 vna，流通 382.6 亿）", def:true},
      {name:"复旦微电", code:"688385", seg:"卫星制造/载荷", note:"宇航级 FPGA（★跨链 ai，流通 279.6 亿）", def:true},
      {name:"盟升电子", code:"688311", seg:"卫星制造/载荷", note:"星载/弹载测控与卫星导航终端（流通 38.7 亿，科创板）", def:true},
      {name:"盛路通信", code:"002446", seg:"卫星制造/载荷", note:"微波天线/军工通信（流通 62.7 亿）", def:true},
      {name:"国光电气", code:"688776", seg:"卫星制造/载荷", note:"微波真空器件/宇航配套（★跨链 fusion，流通 46.3 亿）", def:true},
      {name:"天奥电子", code:"002935", seg:"卫星制造/载荷", note:"时间频率/北斗授时（中国电科十所，流通 69.4 亿）", def:true},
      {name:"铖昌科技", code:"001270", seg:"卫星制造/载荷", note:"星载 T/R 芯片（★跨链 defense；本链最纯的商业航天标的之一）", def:true},
      // —— 地面/测控/终端 6 条 ——（1 条跨链复用：坤恒顺维）
      {name:"星网宇达", code:"002829", seg:"地面/测控/终端", note:"惯导/卫星通信终端（流通 27.3 亿 <30 亿 ⇒ def:false）", def:false},
      {name:"华测导航", code:"300627", seg:"地面/测控/终端", note:"北斗高精度定位/测绘（流通 165.5 亿）", def:true},
      {name:"坤恒顺维", code:"688283", seg:"地面/测控/终端", note:"卫星/雷达测试仿真（★跨链 vna，流通 31.7 亿）", def:true},
      {name:"三维通信", code:"002115", seg:"地面/测控/终端", note:"卫星通信/网优（卫星互联网地面侧，流通 75.1 亿）", def:true},
      {name:"普天科技", code:"002544", seg:"地面/测控/终端", note:"卫星通信+智慧城市（中国电科系，流通 101.8 亿）", def:true},
      {name:"安达维尔", code:"300719", seg:"地面/测控/终端", note:"航空机载维修/地面保障（流通 21.3 亿 <30 亿 ⇒ def:false）", def:false},
      // —— 卫星应用/运营 4 条 ——（3 条跨链复用：中科星图/航天彩虹/天银机电）
      {name:"中国卫通", code:"601698", seg:"卫星应用/运营", note:"国内高轨卫星通信运营（唯一运营商，流通 944.2 亿）", def:true},
      {name:"中科星图", code:"688568", seg:"卫星应用/运营", note:"遥感数据/数字地球（★跨链 software，流通 231.2 亿）", def:true},
      {name:"航天彩虹", code:"002389", seg:"卫星应用/运营", note:"无人机+航天（★跨链 defense）", def:true},
      {name:"天银机电", code:"300342", seg:"卫星应用/运营", note:"星敏感器/卫星姿控（★跨链 defense）", def:true},
      // —— 材料/配套 4 条 ——（1 条跨链复用：西部超导）
      {name:"中复神鹰", code:"688295", seg:"材料/配套", note:"碳纤维（火箭/卫星结构减重，流通 304.1 亿，科创板）", def:true},
      {name:"西部超导", code:"688122", seg:"材料/配套", note:"钛合金/高温合金（★跨链 fusion，流通 358.0 亿）", def:true},
      {name:"博云新材", code:"002297", seg:"材料/配套", note:"航天材料/刹车副（流通 102.2 亿）", def:true},
      {name:"北摩高科", code:"002985", seg:"材料/配套", note:"刹车/航天配套（流通 89.2 亿）", def:true}
    ]
  },  // ============ 跨境电商（2026-10-14 用户拍板新增：把「跨境/电商服务」这条线讲清楚，而不是把 300592 塞进 AI 面） ============
  /* ⚠ 口径：本条链**只做归类**，不引入任何新代码 —— 4 条全部是池内已有标的（跨链复用），
   *   因此**唯一代码数不变（1544）**、无需重跑任何产物（日线/筹码/选股链都不受影响）。
   *   `300592 华凯易佰` 主挂仍在 `consume/家电/其他消费`（它本就是消费板块公司），这里以「★跨链复用」出现；
   *   另三条同样是复用：`002640 跨境通`（原挂 limitup/10–14 次）· `300785 值得买`（原挂 game/广告营销）· `300792 壹网壹创`（原挂 software/AI应用办公）。
   *   `def` 沿用各票在**原链**里的取值（华凯易佰 true · 壹网壹创 true · 跨境通 false · 值得买 false）——不因换链而改默认自选。 */
  ecom: {
    label: "🛒 跨境电商",
    segOrder: ["跨境电商/卖家", "电商服务/代运营", "内容电商/导购"],
    stocks: [
      {name:"华凯易佰", code:"300592", seg:"跨境电商/卖家", note:"★跨链复用 (consume)：易佰网络，亚马逊/独立站大卖（原华凯创意）", def:true},
      {name:"跨境通", code:"002640", seg:"跨境电商/卖家", note:"★跨链复用 (limitup)：跨境出口 B2C + 进口母婴（原环球易购体系）", def:false},
      {name:"壹网壹创", code:"300792", seg:"电商服务/代运营", note:"★跨链复用 (software)：品牌电商代运营（TP），服务宝洁/百雀羚等", def:true},
      {name:"值得买", code:"300785", seg:"内容电商/导购", note:"★跨链复用 (game)：什么值得买，内容导购 + AI 导购（华夏万维）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"狮头股份", code:"600539", seg:"跨境电商/卖家", note:"原「一年涨停≥10次」池 · 行业 互联网电商 · 近一年涨停 16 次（末日 2026-08-20）· 流通 31.3 亿", def:false, board:"main"},
      {name:"丽人丽妆", code:"605136", seg:"跨境电商/卖家", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 互联网电商 · 2连板 · 封单 1.84亿 · 成交 0.43亿 · +9.96%（2026-10-12）", def:false, board:"main"}
    ]
  },
  // ============ 有色/资源（2026-08 新增：黄金避险+铜铝供需偏紧+稀土战略属性，资源涨价主线） ============
  metal: {
    label: "🥇 有色/资源",
    segOrder: ["黄金", "白银", "铜", "铝", "稀土/磁材", "小金属", "超硬材料/培育钻石"],
    stocks: [
      // —— 默认 25 只（全部可交易；2026-09 把湖南白银 002716、白银有色 601212 从备选池提为默认：白银链 6 只原先只有 4 只可见） ——
      {name:"紫金矿业", code:"601899", seg:"黄金", note:"黄金+铜双龙头，全球化矿企", def:true},
      {name:"山东黄金", code:"600547", seg:"黄金", note:"黄金储量/产量龙头", def:true},
      {name:"中金黄金", code:"600489", seg:"黄金", note:"央企黄金龙头", def:true},
      {name:"赤峰黄金", code:"600988", seg:"黄金", note:"高成长金矿，海外并购扩张", def:true},
      {name:"湖南黄金", code:"002155", seg:"黄金", note:"黄金+锑双主业，锑价新高受益", def:true},
      {name:"山金国际", code:"000975", seg:"黄金", note:"低成本金矿，山东黄金入主", def:true},
      {name:"兴业银锡", code:"000426", seg:"白银", note:"白银+锡双龙头，银矿储量国内前列", def:true},
      {name:"盛达资源", code:"000603", seg:"白银", note:"白银龙头(银都矿业)，金银铅锌多金属", def:true},
      {name:"豫光金铅", code:"600531", seg:"白银", note:"白银冶炼龙头，白银产量国内第一梯队", def:true},
      {name:"国城矿业", code:"000688", seg:"白银", note:"白银+铅锌，内蒙古银矿", def:true},
      {name:"江西铜业", code:"600362", seg:"铜", note:"铜冶炼/铜矿龙头", def:true},
      {name:"铜陵有色", code:"000630", seg:"铜", note:"铜冶炼+铜加工", def:true},
      {name:"云南铜业", code:"000878", seg:"铜", note:"铜冶炼央企", def:true},
      {name:"洛阳钼业", code:"603993", seg:"铜", note:"铜钴双轮，刚果金 TFM 矿", def:true},
      {name:"中国铝业", code:"601600", seg:"铝", note:"电解铝/氧化铝龙头", def:true},
      {name:"云铝股份", code:"000807", seg:"铝", note:"绿色水电铝，云南产能", def:true},
      {name:"神火股份", code:"000933", seg:"铝", note:"电解铝+煤炭双主业", def:true},
      {name:"南山铝业", code:"600219", seg:"铝", note:"铝全产业链+高端铝材", def:true},
      {name:"北方稀土", code:"600111", seg:"稀土/磁材", note:"轻稀土龙头，配额核心", def:true},
      {name:"中国稀土", code:"000831", seg:"稀土/磁材", note:"央企稀土整合平台", def:true},
      {name:"盛和资源", code:"600392", seg:"稀土/磁材", note:"稀土矿+冶炼分离，海外资源", def:true},
      {name:"金力永磁", code:"300748", seg:"稀土/磁材", note:"高性能钕铁硼磁材龙头", def:true},
      {name:"中科三环", code:"000970", seg:"稀土/磁材", note:"钕铁硼磁材老牌龙头", def:true},
      {name:"锡业股份", code:"000960", seg:"小金属", note:"全球锡龙头，锡价上行受益", def:true},
      {name:"驰宏锌锗", code:"600497", seg:"小金属", note:"铅锌+锗，锗战略金属", def:true},
      {name:"章源钨业", code:"002378", seg:"小金属", note:"钨精矿/APT，钨价上行", def:true},
      {name:"云南锗业", code:"002428", seg:"小金属", note:"锗龙头，军工/红外/光纤", def:true},
      // —— 备选池 ——
      {name:"西部黄金", code:"601069", seg:"黄金", note:"新疆金矿", def:false},
      {name:"天山铝业", code:"002532", seg:"铝", note:"电解铝一体化", def:false},
      {name:"西部矿业", code:"601168", seg:"铜", note:"铜铅锌多金属矿", def:false},
      {name:"中稀有色", code:"600259", seg:"稀土/磁材", note:"中重稀土，广东国资", def:false},
      {name:"宁波韵升", code:"600366", seg:"稀土/磁材", note:"钕铁硼磁材", def:false},
      {name:"正海磁材", code:"300224", seg:"稀土/磁材", note:"钕铁硼+新能源车磁材", def:false},
      {name:"华锡有色", code:"600301", seg:"小金属", note:"锡锑锌多金属", def:false},
      {name:"湖南白银", code:"002716", seg:"白银", note:"白银冶炼，湖南国资控股", def:true},
      {name:"白银有色", code:"601212", seg:"白银", note:"白银+铜铅锌冶炼央企", def:true},
      // —— 2026-09 新增：超硬材料/培育钻石（金刚石散热从0到1） ——
      {name:"黄河旋风", code:"600172", seg:"超硬材料/培育钻石", note:"人造金刚石龙头，金刚石散热题材", def:true},
      {name:"力量钻石", code:"301071", seg:"超硬材料/培育钻石", note:"培育钻石+工业金刚石，高成长", def:true},
      {name:"四方达", code:"300179", seg:"超硬材料/培育钻石", note:"复合超硬材料，油气/刀具/散热", def:true},
      {name:"国机精工", code:"002046", seg:"超硬材料/培育钻石", note:"超硬材料+轴承，央企", def:true}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"招金黄金", code:"000506", seg:"黄金", note:"原「一年涨停≥10次」池 · 行业 贵金属 · 近一年涨停 20 次（末日 2026-08-10）· 流通 149.9 亿", def:false, board:"main"},
      {name:"中钨高新", code:"000657", seg:"小金属", note:"原「一年涨停≥10次」池 · 行业 小金属 · 近一年涨停 15 次（末日 2026-08-05）· 流通 699.8 亿", def:false, board:"main"},
      {name:"锌业股份", code:"000751", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 10 次（末日 2026-08-05）· 流通 70.6 亿", def:false, board:"main"},
      {name:"大中矿业", code:"001203", seg:"小金属", note:"原「一年涨停≥10次」池 · 行业 冶钢原料 · 近一年涨停 17 次（末日 2026-04-29）· 流通 268.8 亿", def:false, board:"main"},
      {name:"四川黄金", code:"001337", seg:"黄金", note:"原「一年涨停≥10次」池 · 行业 贵金属 · 近一年涨停 14 次（末日 2026-08-05）· 流通 189.9 亿", def:false, board:"main"},
      {name:"西部材料", code:"002149", seg:"小金属", note:"原「一年涨停≥10次」池 · 行业 小金属 · 近一年涨停 14 次（末日 2026-05-06）· 流通 151.3 亿", def:false, board:"main"},
      {name:"精艺股份", code:"002295", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 10 次（末日 2026-09-09）· 流通 23.6 亿", def:false, board:"main"},
      {name:"常宝股份", code:"002478", seg:"小金属", note:"原「一年涨停≥10次」池 · 行业 特钢Ⅱ · 近一年涨停 11 次（末日 2026-08-25）· 流通 46.2 亿", def:false, board:"main"},
      {name:"*ST利源", code:"002501", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 15 次（末日 2026-08-04）· 流通 46.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"闽发铝业", code:"002578", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 12 次（末日 2026-08-28）· 流通 35.3 亿", def:false, board:"main"},
      {name:"和胜股份", code:"002824", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 11 次（末日 2026-09-16）· 流通 49.3 亿", def:false, board:"main"},
      {name:"翔鹭钨业", code:"002842", seg:"小金属", note:"原「一年涨停≥10次」池 · 行业 小金属 · 近一年涨停 21 次（末日 2026-08-10）· 流通 78.3 亿", def:false, board:"main"},
      {name:"福达合金", code:"603045", seg:"稀土/磁材", note:"原「一年涨停≥10次」池 · 行业 金属新材料 · 近一年涨停 16 次（末日 2026-08-28）· 流通 58.0 亿", def:false, board:"main"},
      {name:"江南新材", code:"603124", seg:"稀土/磁材", note:"原「一年涨停≥10次」池 · 行业 金属新材料 · 近一年涨停 12 次（末日 2026-09-23）· 流通 84.7 亿", def:false, board:"main"},
      {name:"丽岛新材", code:"603937", seg:"铜", note:"原「一年涨停≥10次」池 · 行业 工业金属 · 近一年涨停 10 次（末日 2026-09-23）· 流通 26.4 亿", def:false, board:"main"},
      {name:"深圳新星", code:"603978", seg:"稀土/磁材", note:"原「一年涨停≥10次」池 · 行业 金属新材料 · 近一年涨停 11 次（末日 2026-09-02）· 流通 55.5 亿", def:false, board:"main"}
    ,
      {name:"鄂尔多斯", code:"600295", seg:"小金属", note:"龙虎榜净买-0.10亿（买0.32亿/卖0.43亿） · 当日-7.10% · 东财行业 冶钢原料（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"安阳钢铁", code:"600569", seg:"小金属", note:"涨停 · 封单0.29亿 · 成交2.08亿 · +10.29% · 东财行业 普钢（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"马矿股份", code:"601123", seg:"小金属", note:"龙虎榜净买-0.17亿（买0.57亿/卖0.75亿） · 当日-3.98% · 东财行业 冶钢原料（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"鼎胜新材", code:"603876", seg:"铜", note:"涨停 · 封单0.65亿 · 成交2.72亿 · +9.97% · 东财行业 工业金属（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"常铝股份", code:"002160", seg:"铜", note:"炸板 · 成交2.95亿 · +2.21% · 炸板2次 · 东财行业 工业金属（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ]
  },
  // ============ 低空经济（2026-08 新增：eVTOL 商业化+低空基建政策催化，与军工商业航天互补） ============
  lowalt: {
    label: "🛩️ 低空经济",
    segOrder: ["eVTOL/整机", "无人机", "空管/基建/运营", "核心部件"],
    stocks: [
      // —— 默认 15 只（全部可交易） ——
      {name:"万丰奥威", code:"002085", seg:"eVTOL/整机", note:"钻石飞机+eVTOL 双布局，通航龙头", def:true},
      {name:"中信海直", code:"000099", seg:"eVTOL/整机", note:"通用航空运营龙头，低空运营", def:true},
      {name:"山河智能", code:"002097", seg:"eVTOL/整机", note:"通航飞机+无人机，参股山河星航", def:true},
      {name:"宗申动力", code:"001696", seg:"无人机", note:"无人机发动机/航空动力，低空动力核心", def:true},
      {name:"炼石航空", code:"000697", seg:"无人机", note:"航空零部件+无人机，参股朗星无人机", def:true},
      {name:"广联航空", code:"300900", seg:"无人机", note:"无人机整机/零部件，航空工装", def:true},
      {name:"四创电子", code:"600990", seg:"空管/基建/运营", note:"雷达(预警机/低空监视)，空管设备", def:true},
      {name:"四川九洲", code:"000801", seg:"空管/基建/运营", note:"空管系统+军工电子", def:true},
      {name:"深城交", code:"301091", seg:"空管/基建/运营", note:"低空基建规划/运营，深圳国资", def:true},
      {name:"华设集团", code:"603018", seg:"空管/基建/运营", note:"低空经济基建设计", def:true},
      {name:"苏交科", code:"300284", seg:"空管/基建/运营", note:"低空基建/检测设计", def:true},
      {name:"卧龙电驱", code:"600580", seg:"核心部件", note:"航空电驱电机，电动航空核心", def:true},
      {name:"蓝海华腾", code:"300484", seg:"核心部件", note:"电控/电驱，eVTOL 动力配套", def:true},
      {name:"英搏尔", code:"300681", seg:"核心部件", note:"电机电控，飞行器动力配套", def:true},
      {name:"光洋股份", code:"002708", seg:"核心部件", note:"轴承/减速器，飞行器零部件", def:true},
      // —— 备选池 ——
      {name:"*ST中岩", code:"002542", seg:"空管/基建/运营", note:"低空机场基建", def:false},
      {name:"设计总院", code:"603357", seg:"空管/基建/运营", note:"低空基建设计", def:false},
      {name:"欣锐科技", code:"300745", seg:"核心部件", note:"车载电源/飞行器电源", def:false},
      {name:"安泰科技", code:"000969", seg:"核心部件", note:"稀土永磁+非晶材料，电机材料", def:false},
      {name:"莱斯信息", code:"688631", seg:"空管/基建/运营", note:"空管系统龙头(科创板)", def:false},
      {name:"中无人机", code:"688297", seg:"无人机", note:"翼龙无人机整机龙头(科创板)", def:false},
      {name:"纵横股份", code:"688070", seg:"无人机", note:"工业无人机(科创板)", def:false}
    ]
  },
  // ============ 汽车智能驾驶（2026-08 新增：L3 智驾+FSD 入华预期，与机器人共享供应链） ============
  auto: {
    label: "🚗 汽车智能驾驶",
    segOrder: ["整车", "智能驾驶(芯片/域控)", "激光雷达/传感器", "线控底盘/零部件"],
    stocks: [
      // —— 默认 18 只（全部可交易） ——
      {name:"比亚迪", code:"002594", seg:"整车", note:"新能源整车+刀片电池龙头，智驾平权", def:true},
      {name:"赛力斯", code:"601127", seg:"整车", note:"问界品牌，华为智驾深度合作", def:true},
      {name:"长城汽车", code:"601633", seg:"整车", note:"SUV 龙头，坦克/智驾布局", def:true},
      {name:"长安汽车", code:"000625", seg:"整车", note:"深蓝/阿维塔，华为 HI 模式", def:true},
      {name:"德赛西威", code:"002920", seg:"智能驾驶(芯片/域控)", note:"智驾域控龙头，绑定英伟达/高通", def:true},
      {name:"中科创达", code:"300496", seg:"智能驾驶(芯片/域控)", note:"智能汽车操作系统/座舱", def:true},
      {name:"四维图新", code:"002405", seg:"智能驾驶(芯片/域控)", note:"高精地图+智驾芯片(地平线合作)", def:true},
      {name:"均胜电子", code:"600699", seg:"智能驾驶(芯片/域控)", note:"汽车电子+智能座舱/域控", def:true},
      {name:"华阳集团", code:"002906", seg:"智能驾驶(芯片/域控)", note:"座舱/HUD，华为智选合作", def:true},
      {name:"水晶光电", code:"002273", seg:"激光雷达/传感器", note:"光学元件，车载 HUD/激光雷达滤光", def:true},
      {name:"永新光学", code:"603297", seg:"激光雷达/传感器", note:"车载镜头/激光雷达光学", def:true},
      {name:"联创电子", code:"002036", seg:"激光雷达/传感器", note:"车载镜头+触控显示", def:true},
      {name:"福晶科技", code:"002222", seg:"激光雷达/传感器", note:"非线性光学晶体，激光雷达光源", def:true},
      {name:"伯特利", code:"603596", seg:"线控底盘/零部件", note:"线控制动(WCBS)龙头", def:true},
      {name:"亚太股份", code:"002284", seg:"线控底盘/零部件", note:"线控制动/底盘电控", def:true},
      {name:"万安科技", code:"002590", seg:"线控底盘/零部件", note:"线控底盘+电控", def:true},
      {name:"浙江世宝", code:"002703", seg:"线控底盘/零部件", note:"线控转向(R-EPS)", def:true},
      {name:"保隆科技", code:"603197", seg:"线控底盘/零部件", note:"空气悬架+传感器", def:true},
      // —— 备选池 ——
      {name:"江淮汽车", code:"600418", seg:"整车", note:"华为尊界合作", def:false},
      {name:"北汽蓝谷", code:"600733", seg:"整车", note:"享界，华为智选", def:false},
      {name:"广汽集团", code:"601238", seg:"整车", note:"埃安+昊铂，L3 布局", def:false},
      {name:"光庭信息", code:"301221", seg:"智能驾驶(芯片/域控)", note:"智能座舱/驾驶软件", def:false},
      {name:"万集科技", code:"300552", seg:"激光雷达/传感器", note:"激光雷达+ETC", def:false},
      {name:"索菱股份", code:"002766", seg:"智能驾驶(芯片/域控)", note:"车联网/智能座舱", def:false},
      {name:"嵘泰股份", code:"605133", seg:"线控底盘/零部件", note:"铝合金压铸，转向/电驱壳体", def:false},
      // —— 2026-09 补充：汽车智驾小盘弹性标的 ——
      {name:"路畅科技", code:"002813", seg:"智能驾驶(芯片/域控)", note:"车载导航/智能座舱小盘[弹性]", def:true},
      {name:"启明信息", code:"002232", seg:"智能驾驶(芯片/域控)", note:"车联网/智能交通(一汽系)[弹性]", def:true},
      {name:"天迈科技", code:"300807", seg:"智能驾驶(芯片/域控)", note:"车联网/智能公交小盘[弹性]", def:true},
      {name:"兴民智通", code:"002355", seg:"智能驾驶(芯片/域控)", note:"车联网+钢制车轮，小盘[弹性]", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"众捷股份", code:"301560", seg:"线控底盘/零部件", note:"汽车铝制零部件（热管理/底盘）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"海马汽车", code:"000572", seg:"整车", note:"原「一年涨停≥10次」池 · 行业 乘用车 · 近一年涨停 14 次（末日 2026-09-14）· 流通 63.9 亿", def:false, board:"main"},
      {name:"模塑科技", code:"000700", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-07-02）· 流通 102.0 亿", def:false, board:"main"},
      {name:"众泰汽车", code:"000980", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 13 次（末日 2026-09-28）· 流通 101.9 亿", def:false, board:"main"},
      {name:"山子高科", code:"000981", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 14 次（末日 2026-09-17）· 流通 249.3 亿", def:false, board:"main"},
      {name:"飞龙股份", code:"002536", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 14 次（末日 2026-09-02）· 流通 224.4 亿", def:false, board:"main"},
      {name:"ST八菱", code:"002592", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 22 次（末日 2026-07-02）· 流通 16.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"华锋股份", code:"002806", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 11 次（末日 2026-09-16）· 流通 23.7 亿", def:false, board:"main"},
      {name:"瑞玛精密", code:"002976", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-09-16）· 流通 23.2 亿", def:false, board:"main"},
      {name:"威帝股份", code:"603023", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-09-16）· 流通 22.5 亿", def:false, board:"main"},
      {name:"圣龙股份", code:"603178", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 12 次（末日 2026-08-31）· 流通 36.7 亿", def:false, board:"main"},
      {name:"晋拓股份", code:"603211", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 11 次（末日 2026-07-10）· 流通 48.9 亿", def:false, board:"main"},
      {name:"日盈电子", code:"603286", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 13 次（末日 2026-09-07）· 流通 48.4 亿", def:false, board:"main"},
      {name:"迪生力", code:"603335", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-08-05）· 流通 25.3 亿", def:false, board:"main"},
      {name:"秦安股份", code:"603758", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-08-25）· 流通 43.4 亿", def:false, board:"main"},
      {name:"ST金鸿顺", code:"603922", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 10 次（末日 2026-08-12）· 流通 19.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"长源东谷", code:"603950", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 19 次（末日 2026-08-31）· 流通 147.8 亿", def:false, board:"main"},
      {name:"天普股份", code:"605255", seg:"线控底盘/零部件", note:"原「一年涨停≥10次」池 · 行业 汽车零部件 · 近一年涨停 32 次（末日 2026-07-15）· 流通 72.5 亿", def:false, board:"main"}
    ,
      {name:"征和工业", code:"003033", seg:"整车", note:"龙虎榜净买-0.63亿（买0.35亿/卖0.98亿） · 当日-10.00% · 东财行业 摩托车及其他（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"肇民科技", code:"301000", seg:"线控底盘/零部件", note:"涨停 · 封单1.00亿 · 成交4.42亿 · +20.00% · 东财行业 汽车零部件（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"美晨科技", code:"300237", seg:"线控底盘/零部件", note:"龙虎榜净买-0.01亿（买0.72亿/卖0.72亿） · 当日+20.00% · 东财行业 汽车零部件（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"金固股份", code:"002488", seg:"线控底盘/零部件", note:"涨停 · 封单0.63亿 · 成交4.57亿 · +10.00% · 东财行业 汽车零部件（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"阿尔特", code:"300825", seg:"线控底盘/零部件", note:"炸板 · 成交8.78亿 · +15.43% · 炸板1次 · 东财行业 汽车服务（自动补链 2026-11-09 炸板池）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"},
      {name:"金杯汽车", code:"600609", seg:"线控底盘/零部件", note:"涨停 · 封单0.01亿 · 成交2.81亿 · +10.13% · 东财行业 汽车零部件（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"新坐标", code:"603040", seg:"线控底盘/零部件", note:"炸板 · 成交3.03亿 · +8.48% · 炸板1次 · 东财行业 汽车零部件（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"华培动力", code:"603121", seg:"线控底盘/零部件", note:"涨停 · 封单0.01亿 · 成交0.74亿 · +10.01% · 东财行业 汽车零部件（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 消费电子/AI终端（2026-08 新增：AI 手机/AI 眼镜/可穿戴，AI 硬件落地载体） ============
  consumer: {
    label: "📱 消费电子/AI终端",
    segOrder: ["果链/整机组装", "AI眼镜/可穿戴", "光学/面板", "PCB/连接器"],
    stocks: [
      // —— 默认 17 只（全部可交易） ——
      {name:"立讯精密", code:"002475", seg:"果链/整机组装", note:"苹果核心组装+AI 服务器连接", def:true},
      {name:"歌尔股份", code:"002241", seg:"果链/整机组装", note:"声学/VR/AR 整机，AI 眼镜核心代工", def:true},
      {name:"蓝思科技", code:"300433", seg:"果链/整机组装", note:"玻璃/结构件龙头，AI 终端外观件", def:true},
      {name:"*ST闻泰", code:"600745", seg:"果链/整机组装", note:"ODM 龙头+功率半导体", def:true},
      {name:"领益智造", code:"002600", seg:"果链/整机组装", note:"精密功能件，果链核心", def:true},
      {name:"佳禾智能", code:"300793", seg:"AI眼镜/可穿戴", note:"智能耳机/AI 眼镜代工", def:true},
      {name:"漫步者", code:"002351", seg:"AI眼镜/可穿戴", note:"音频龙头，AI 耳机", def:true},
      {name:"博士眼镜", code:"300622", seg:"AI眼镜/可穿戴", note:"眼镜零售龙头，AI 眼镜渠道", def:true},
      {name:"亿道信息", code:"001314", seg:"AI眼镜/可穿戴", note:"AI 眼镜/XR 整机方案", def:true},
      {name:"京东方A", code:"000725", seg:"光学/面板", note:"面板龙头，折叠屏/车载显示", def:true},
      {name:"TCL科技", code:"000100", seg:"光学/面板", note:"面板双雄，华星光电", def:true},
      {name:"深天马A", code:"000050", seg:"光学/面板", note:"中小尺寸面板", def:true},
      {name:"欧菲光", code:"002456", seg:"光学/面板", note:"光学模组/摄像头", def:true},
      {name:"鹏鼎控股", code:"002938", seg:"PCB/连接器", note:"PCB 全球龙头，苹果链", def:true},
      {name:"东山精密", code:"002384", seg:"PCB/连接器", note:"软板+精密制造，果链", def:true},
      {name:"电连技术", code:"300679", seg:"PCB/连接器", note:"射频连接器/微型连接器", def:true},
      {name:"景旺电子", code:"603228", seg:"PCB/连接器", note:"PCB 龙头(汽车/服务器/消费)；股性28.5[高弹性]", def:true},
      {name:"崇达技术", code:"002815", seg:"PCB/连接器", note:"PCB，高端HDI/服务器板；股性26.4[高弹性]", def:true},
      {name:"瑞德智能", code:"301135", seg:"AI眼镜/可穿戴", note:"智能控制器，AI 终端配套", def:true},
      // —— 备选池 ——
      {name:"环旭电子", code:"601231", seg:"果链/整机组装", note:"SiP 模组，苹果链", def:false},
      {name:"长盈精密", code:"300115", seg:"果链/整机组装", note:"结构件/连接器", def:false},
      {name:"共达电声", code:"002655", seg:"AI眼镜/可穿戴", note:"微型声学器件", def:false},
      {name:"春秋电子", code:"603890", seg:"果链/整机组装", note:"笔记本结构件", def:false},
      {name:"恒玄科技", code:"688608", seg:"AI眼镜/可穿戴", note:"AI 眼镜主控 SoC 龙头(科创板)", def:false},
      {name:"中科蓝讯", code:"688332", seg:"AI眼镜/可穿戴", note:"蓝牙音频 SoC(科创板)", def:false},
      // —— 科创板补缺（需交易权限） ——
      {name:"传音控股", code:"688036", seg:"果链/整机组装", note:"非洲手机之王，全球出货前五，AI 终端布局(科创板)", def:true},
      {name:"极米科技", code:"688696", seg:"光学/面板", note:"智能投影龙头(科创板)", def:false},
      {name:"光峰科技", code:"688007", seg:"光学/面板", note:"激光显示(ALPD)光源龙头(科创板)", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"秋田微", code:"300939", seg:"光学/面板", note:"液晶显示模组/触控（中小尺寸）", def:false},
      {name:"联合光电", code:"300691", seg:"光学/面板", note:"光学镜头（安防为主，车载/投影）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"深华发Ａ", code:"000020", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 13 次（末日 2026-09-28）· 流通 24.7 亿", def:false, board:"main"},
      {name:"华塑控股", code:"000509", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 14 次（末日 2026-09-18）· 流通 36.8 亿", def:false, board:"main"},
      {name:"华映科技", code:"000536", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 11 次（末日 2026-09-01）· 流通 90.1 亿", def:false, board:"main"},
      {name:"盈方微", code:"000670", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 其他电子Ⅱ · 近一年涨停 11 次（末日 2026-09-16）· 流通 54.4 亿", def:false, board:"main"},
      {name:"联域股份", code:"001326", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 照明设备Ⅱ · 近一年涨停 11 次（末日 2026-09-16）· 流通 23.6 亿", def:false, board:"main"},
      {name:"ST得润", code:"002055", seg:"果链/整机组装", note:"原「一年涨停≥10次」池 · 行业 消费电子 · 近一年涨停 12 次（末日 2026-06-30）· 流通 36.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST合力泰", code:"002217", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 10 次（末日 2026-07-03）· 流通 107.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"勤上股份", code:"002638", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 照明设备Ⅱ · 近一年涨停 10 次（末日 2026-09-23）· 流通 59.9 亿", def:false, board:"main"},
      {name:"可立克", code:"002782", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 其他电子Ⅱ · 近一年涨停 10 次（末日 2026-06-16）· 流通 65.0 亿", def:false, board:"main"},
      {name:"京泉华", code:"002885", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 其他电子Ⅱ · 近一年涨停 17 次（末日 2026-08-10）· 流通 56.2 亿", def:false, board:"main"},
      {name:"亚世光电", code:"002952", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 10 次（末日 2026-08-28）· 流通 25.2 亿", def:false, board:"main"},
      {name:"旭光电子", code:"600353", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 其他电子Ⅱ · 近一年涨停 17 次（末日 2026-08-21）· 流通 210.6 亿", def:false, board:"main"},
      {name:"彩虹股份", code:"600707", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 13 次（末日 2026-08-18）· 流通 300.3 亿", def:false, board:"main"},
      {name:"可川科技", code:"603052", seg:"果链/整机组装", note:"原「一年涨停≥10次」池 · 行业 消费电子 · 近一年涨停 23 次（末日 2026-09-16）· 流通 85.9 亿", def:false, board:"main"},
      {name:"科森科技", code:"603626", seg:"果链/整机组装", note:"原「一年涨停≥10次」池 · 行业 消费电子 · 近一年涨停 17 次（末日 2026-09-18）· 流通 129.7 亿", def:false, board:"main"},
      {name:"利通电子", code:"603629", seg:"果链/整机组装", note:"原「一年涨停≥10次」池 · 行业 消费电子 · 近一年涨停 27 次（末日 2026-08-14）· 流通 330.0 亿", def:false, board:"main"},
      {name:"沃格光电", code:"603773", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 光学光电子 · 近一年涨停 28 次（末日 2026-09-23）· 流通 171.3 亿", def:false, board:"main"},
      {name:"睿能科技", code:"603933", seg:"光学/面板", note:"原「一年涨停≥10次」池 · 行业 其他电子Ⅱ · 近一年涨停 15 次（末日 2026-07-13）· 流通 37.1 亿", def:false, board:"main"},
      {name:"昀冢科技", code:"688260", seg:"果链/整机组装", note:"原「一年涨停≥10次」池 · 行业 消费电子 · 近一年涨停 10 次（末日 2026-07-29）· 流通 105.6 亿 · 20% 板", def:false, board:"star"}
    ,
      {name:"国光电器", code:"002045", seg:"果链/整机组装", note:"炸板 · 成交12.54亿 · -0.40% · 炸板2次 · 东财行业 消费电子（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"精研科技", code:"300709", seg:"果链/整机组装", note:"涨停 · 封单0.50亿 · 成交11.05亿 · +20.01% · 东财行业 消费电子（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"阳光照明", code:"600261", seg:"光学/面板", note:"龙虎榜净买0.35亿（买3.04亿/卖2.69亿） · 当日+9.98% · 东财行业 照明设备Ⅱ（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"康冠科技", code:"001308", seg:"光学/面板", note:"炸板 · 成交5.37亿 · +5.01% · 炸板1次 · 东财行业 光学光电子（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"智动力", code:"300686", seg:"果链/整机组装", note:"龙虎榜净买0.48亿（买1.32亿/卖0.84亿） · 当日+20.00% · 东财行业 消费电子（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"翰博高新", code:"301321", seg:"光学/面板", note:"炸板 · 成交4.43亿 · +14.79% · 炸板1次 · 东财行业 光学光电子（自动补链 2026-11-09 炸板池）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"},
      {name:"盛洋科技", code:"603703", seg:"光学/面板", note:"涨停 · 封单0.03亿 · 成交4.79亿 · +10.01% · 东财行业 光学光电子（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 煤炭/石油石化（2026-08 新增：资源涨价主线延伸，成品油调价+煤价中枢上移） ============
  energy: {
    label: "⛽ 煤炭/石油石化",
    segOrder: ["煤炭", "石油石化", "油服"],
    stocks: [
      // —— 默认 13 只（全部可交易） ——
      {name:"中国神华", code:"601088", seg:"煤炭", note:"煤炭+电力一体化龙头，高股息", def:true},
      {name:"陕西煤业", code:"601225", seg:"煤炭", note:"动力煤龙头，低成本+高分红", def:true},
      {name:"中煤能源", code:"601898", seg:"煤炭", note:"央企煤炭，煤化工延伸", def:true},
      {name:"兖矿能源", code:"600188", seg:"煤炭", note:"煤炭+化工，海外布局", def:true},
      {name:"山西焦煤", code:"000983", seg:"煤炭", note:"焦煤龙头，炼焦煤涨价受益", def:true},
      {name:"中国石油", code:"601857", seg:"石油石化", note:"油气一体化央企，油价弹性", def:true},
      {name:"中国石化", code:"600028", seg:"石油石化", note:"炼化+销售一体化，高股息", def:true},
      {name:"中国海油", code:"600938", seg:"石油石化", note:"海上油气龙头，成本优势+高分红", def:true},
      {name:"荣盛石化", code:"002493", seg:"石油石化", note:"炼化一体化，浙石化", def:true},
      {name:"恒力石化", code:"600346", seg:"石油石化", note:"炼化一体化，全产业链", def:true},
      {name:"中海油服", code:"601808", seg:"油服", note:"海上油服龙头，资本开支受益", def:true},
      {name:"海油工程", code:"600583", seg:"油服", note:"海洋工程总包，中海油系", def:true},
      {name:"杰瑞股份", code:"002353", seg:"油服", note:"压裂设备龙头+燃机（AIDC 数据中心供电，北美百亿复购订单，双Β成长）", def:true},
      // —— 备选池 ——
      {name:"潞安环能", code:"601699", seg:"煤炭", note:"喷吹煤/焦煤", def:false},
      {name:"淮北矿业", code:"600985", seg:"煤炭", note:"焦煤+化工", def:false},
      {name:"平煤股份", code:"601666", seg:"煤炭", note:"焦煤，低估值高分红", def:false},
      {name:"晋控煤业", code:"601001", seg:"煤炭", note:"动力煤，山西国资", def:false},
      {name:"东方盛虹", code:"000301", seg:"石油石化", note:"炼化一体化(盛虹炼化)", def:false},
      {name:"卫星化学", code:"002648", seg:"石油石化", note:"轻烃一体化，乙烷裂解", def:false},
      {name:"宝丰能源", code:"600989", seg:"石油石化", note:"煤制烯烃龙头", def:false},
      {name:"广汇能源", code:"600256", seg:"石油石化", note:"LNG+煤化工+煤炭", def:false},
      {name:"中油工程", code:"600339", seg:"油服", note:"油气工程建设央企", def:false},
      {name:"石化油服", code:"600871", seg:"油服", note:"油田技术服务", def:false},
      {name:"通源石油", code:"300164", seg:"油服", note:"射孔技术服务；股性17.3[高弹性]", def:true},
      {name:"博迈科", code:"603727", seg:"油服", note:"海洋油气模块建造", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"新大洲A", code:"000571", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 煤炭开采 · 近一年涨停 12 次（末日 2026-08-03）· 流通 48.8 亿", def:false, board:"main"},
      {name:"*ST准油", code:"002207", seg:"油服", note:"原「一年涨停≥10次」池 · 行业 油服工程 · 近一年涨停 27 次（末日 2026-07-23）· 流通 13.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"仁智股份", code:"002629", seg:"油服", note:"原「一年涨停≥10次」池 · 行业 油服工程 · 近一年涨停 10 次（末日 2026-06-01）· 流通 16.0 亿", def:false, board:"main"},
      {name:"贝肯能源", code:"002828", seg:"油服", note:"原「一年涨停≥10次」池 · 行业 油服工程 · 近一年涨停 10 次（末日 2026-08-10）· 流通 21.2 亿", def:false, board:"main"},
      {name:"郑州煤电", code:"600121", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 煤炭开采 · 近一年涨停 12 次（末日 2026-09-09）· 流通 64.9 亿", def:false, board:"main"},
      {name:"大有能源", code:"600403", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 煤炭开采 · 近一年涨停 34 次（末日 2026-09-22）· 流通 173.1 亿", def:false, board:"main"},
      {name:"安泰集团", code:"600408", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 焦炭Ⅱ · 近一年涨停 23 次（末日 2026-10-09）· 流通 37.1 亿", def:false, board:"main"},
      {name:"辽宁能源", code:"600758", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 煤炭开采 · 近一年涨停 11 次（末日 2026-08-06）· 流通 49.7 亿", def:false, board:"main"},
      {name:"ST洲际", code:"600759", seg:"石油石化", note:"原「一年涨停≥10次」池 · 行业 油气开采Ⅱ · 近一年涨停 31 次（末日 2026-08-11）· 流通 92.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"云煤能源", code:"600792", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 焦炭Ⅱ · 近一年涨停 12 次（末日 2026-09-24）· 流通 53.4 亿", def:false, board:"main"},
      {name:"陕西黑猫", code:"601015", seg:"煤炭", note:"原「一年涨停≥10次」池 · 行业 焦炭Ⅱ · 近一年涨停 12 次（末日 2026-08-19）· 流通 74.8 亿", def:false, board:"main"},
      {name:"和顺石油", code:"603353", seg:"石油石化", note:"原「一年涨停≥10次」池 · 行业 炼化及贸易 · 近一年涨停 26 次（末日 2026-10-13）· 流通 64.6 亿", def:false, board:"main"},
      {name:"中曼石油", code:"603619", seg:"油服", note:"原「一年涨停≥10次」池 · 行业 油服工程 · 近一年涨停 11 次（末日 2026-09-08）· 流通 94.7 亿", def:false, board:"main"}
    ,
      {name:"润贝航科", code:"001316", seg:"石油石化", note:"2连板 · 封单0.39亿 · 成交2.47亿 · +9.99% · 东财行业 炼化及贸易（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 银行/保险（2026-08 新增：与券商互补构成大金融，指数行情防御+弹性） ============
  finance: {
    label: "🏦 银行/保险",
    segOrder: ["国有大行", "股份行/城商行", "保险"],
    stocks: [
      // —— 默认 12 只（全部可交易） ——
      {name:"工商银行", code:"601398", seg:"国有大行", note:"宇宙行，高股息", def:true},
      {name:"建设银行", code:"601939", seg:"国有大行", note:"大行龙头，高股息", def:true},
      {name:"农业银行", code:"601288", seg:"国有大行", note:"县域金融，高股息", def:true},
      {name:"中国银行", code:"601988", seg:"国有大行", note:"国际化大行，高股息", def:true},
      {name:"招商银行", code:"600036", seg:"股份行/城商行", note:"零售之王，财富管理", def:true},
      {name:"兴业银行", code:"601166", seg:"股份行/城商行", note:"股份行，同业+绿色金融", def:true},
      {name:"平安银行", code:"000001", seg:"股份行/城商行", note:"集团协同零售银行", def:true},
      {name:"宁波银行", code:"002142", seg:"股份行/城商行", note:"城商行标杆，高成长", def:true},
      {name:"中国平安", code:"601318", seg:"保险", note:"保险+科技综合金融龙头", def:true},
      {name:"中国人寿", code:"601628", seg:"保险", note:"寿险龙头，权益弹性", def:true},
      {name:"中国太保", code:"601601", seg:"保险", note:"产寿险均衡，长端利率弹性", def:true},
      {name:"新华保险", code:"601336", seg:"保险", note:"纯寿险，权益弹性大", def:true},
      // —— 备选池 ——
      {name:"交通银行", code:"601328", seg:"国有大行", note:"大行，高股息", def:false},
      {name:"邮储银行", code:"601658", seg:"国有大行", note:"零售成长性大行", def:false},
      {name:"江苏银行", code:"600919", seg:"股份行/城商行", note:"城商行，高成长", def:false},
      {name:"成都银行", code:"601838", seg:"股份行/城商行", note:"城商行，息差稳健", def:false},
      {name:"杭州银行", code:"600926", seg:"股份行/城商行", note:"城商行，资产质量优", def:false},
      {name:"中国人保", code:"601319", seg:"保险", note:"财险龙头", def:false},
      // —— 2026-09 补充：小盘弹性银行/保险（原池基本是大盘股） ——
      {name:"瑞丰银行", code:"601528", seg:"股份行/城商行", note:"小盘农商行[弹性]", def:true},
      {name:"常熟银行", code:"601128", seg:"股份行/城商行", note:"小微农商行，成长性好[弹性]", def:true},
      {name:"紫金银行", code:"601860", seg:"股份行/城商行", note:"小盘农商行[弹性]", def:false},
      {name:"青岛银行", code:"002948", seg:"股份行/城商行", note:"小盘城商行", def:false},
      {name:"*ST天茂", code:"000627", seg:"保险", note:"国华人寿，小盘保险[弹性]", def:false}
    ]
  },
  // ============ 白酒/消费（2026-08 新增：防御型消费，与成长板块形成对冲） ============
  consume: {
    label: "🍷 白酒/消费",
    segOrder: ["白酒", "食品饮料", "家电/其他消费"],
    stocks: [
      // —— 默认 12 只（全部可交易） ——
      {name:"贵州茅台", code:"600519", seg:"白酒", note:"白酒一哥，批价+分红", def:true},
      {name:"五粮液", code:"000858", seg:"白酒", note:"浓香龙头，次高端", def:true},
      {name:"泸州老窖", code:"000568", seg:"白酒", note:"国窖1573，高毛利", def:true},
      {name:"山西汾酒", code:"600809", seg:"白酒", note:"清香龙头，全国化", def:true},
      {name:"洋河股份", code:"002304", seg:"白酒", note:"绵柔浓香，深度分销", def:true},
      {name:"伊利股份", code:"600887", seg:"食品饮料", note:"乳制品龙头，分红提升", def:true},
      {name:"海天味业", code:"603288", seg:"食品饮料", note:"调味品龙头", def:true},
      {name:"东鹏饮料", code:"605499", seg:"食品饮料", note:"功能饮料高增长", def:true},
      {name:"青岛啤酒", code:"600600", seg:"食品饮料", note:"啤酒龙头，高端化", def:true},
      {name:"美的集团", code:"000333", seg:"家电/其他消费", note:"白电龙头，机器人+海外", def:true},
      {name:"格力电器", code:"000651", seg:"家电/其他消费", note:"空调龙头，高股息", def:true},
      {name:"海尔智家", code:"600690", seg:"家电/其他消费", note:"全球化白电龙头", def:true},
      // —— 备选池 ——
      {name:"古井贡酒", code:"000596", seg:"白酒", note:"徽酒龙头，200 亿营收", def:false},
      {name:"今世缘", code:"603369", seg:"白酒", note:"苏酒，次高端", def:false},
      {name:"安井食品", code:"603345", seg:"食品饮料", note:"速冻食品龙头", def:false},
      {name:"双汇发展", code:"000895", seg:"食品饮料", note:"肉制品龙头，高股息", def:false},
      {name:"涪陵榨菜", code:"002507", seg:"食品饮料", note:"榨菜龙头", def:false},
      {name:"公牛集团", code:"603195", seg:"家电/其他消费", note:"民用电工龙头", def:false},
      // —— 2026-09 补充：小盘弹性白酒/消费（原池以大盘白马为主） ——
      {name:"老白干酒", code:"600559", seg:"白酒", note:"小盘白酒[弹性]，并购武陵/板城", def:true},
      {name:"金种子酒", code:"600199", seg:"白酒", note:"华润系小盘白酒[弹性]", def:true},
      {name:"皇台酒业", code:"000995", seg:"白酒", note:"超小盘白酒[极高弹性，波动大]", def:true},
      {name:"金徽酒", code:"603919", seg:"白酒", note:"甘肃白酒，小盘[弹性]", def:false},
      {name:"伊力特", code:"600197", seg:"白酒", note:"新疆白酒，小盘", def:false},
      {name:"舍得酒业", code:"600702", seg:"白酒", note:"川酒次高端[弹性]", def:false},
      {name:"三只松鼠", code:"300783", seg:"食品饮料", note:"零食量贩渠道，弹性标的", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"会稽山", code:"601579", seg:"食品饮料", note:"黄酒龙头", def:false},
      {name:"古越龙山", code:"600059", seg:"食品饮料", note:"黄酒龙头（国宴用酒）", def:false},
      {name:"百亚股份", code:"003006", seg:"家电/其他消费", note:"一次性卫生用品（自由点）", def:false},
      {name:"九阳股份", code:"002242", seg:"家电/其他消费", note:"小家电（豆浆机/厨房电器）", def:false},
      {name:"奥佳华", code:"002614", seg:"家电/其他消费", note:"按摩椅/健康电器", def:false},
      // 2026-10-14 用户点名「华凯易佰没有进股票池」⇒ 补进（池内首次出现；跨境电商=易佰网络，亚马逊/独立站大卖）
      {name:"华凯易佰", code:"300592", seg:"家电/其他消费", note:"跨境电商（易佰网络：亚马逊/独立站大卖，原华凯创意）· 流通 58.15 亿 —— ⚠ 现挂「其他消费」桶，若要单列「商贸零售/跨境电商」段/链（可复用 002640 跨境通 · 300785 值得买 · 300792 壹网壹创）告诉我", def:true}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"ST三木", code:"000632", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 22 次（末日 2026-08-26）· 流通 16.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST西王", code:"000639", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 食品加工 · 近一年涨停 15 次（末日 2026-08-21）· 流通 16.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"漳州发展", code:"000753", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 12 次（末日 2026-09-24）· 流通 52.4 亿", def:false, board:"main"},
      {name:"中百集团", code:"000759", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 14 次（末日 2026-09-09）· 流通 43.5 亿", def:false, board:"main"},
      {name:"粤桂股份", code:"000833", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 11 次（末日 2026-10-13）· 流通 93.7 亿", def:false, board:"main"},
      {name:"双枪科技", code:"001211", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 10 次（末日 2026-09-18）· 流通 25.6 亿", def:false, board:"main"},
      {name:"华瓷股份", code:"001216", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 13 次（末日 2026-09-22）· 流通 53.8 亿", def:false, board:"main"},
      {name:"七 匹 狼", code:"002029", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 12 次（末日 2026-09-24）· 流通 64.0 亿", def:false, board:"main"},
      {name:"孚日股份", code:"002083", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 纺织制造 · 近一年涨停 21 次（末日 2026-07-29）· 流通 91.7 亿", def:false, board:"main"},
      {name:"海鸥住工", code:"002084", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 17 次（末日 2026-09-21）· 流通 33.8 亿", def:false, board:"main"},
      {name:"ST如意", code:"002193", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 16 次（末日 2026-08-28）· 流通 11.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"禾盛新材", code:"002290", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家电零部件Ⅱ · 近一年涨停 10 次（末日 2026-09-22）· 流通 150.7 亿", def:false, board:"main"},
      {name:"ST云网", code:"002306", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 酒店餐饮 · 近一年涨停 18 次（末日 2026-08-20）· 流通 16.3 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"皇氏集团", code:"002329", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 饮料乳品 · 近一年涨停 10 次（末日 2026-08-13）· 流通 25.9 亿", def:false, board:"main"},
      {name:"康盛股份", code:"002418", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家电零部件Ⅱ · 近一年涨停 16 次（末日 2026-08-31）· 流通 48.6 亿", def:false, board:"main"},
      {name:"金字火腿", code:"002515", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 食品加工 · 近一年涨停 12 次（末日 2026-09-07）· 流通 71.3 亿", def:false, board:"main"},
      {name:"*ST步森", code:"002569", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 26 次（末日 2026-09-17）· 流通 15.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"群兴玩具", code:"002575", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 12 次（末日 2026-08-13）· 流通 29.7 亿", def:false, board:"main"},
      {name:"德尔未来", code:"002631", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 17 次（末日 2026-09-18）· 流通 97.9 亿", def:false, board:"main"},
      {name:"*ST棒杰", code:"002634", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 18 次（末日 2026-07-02）· 流通 17.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST加加", code:"002650", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 调味发酵品Ⅱ · 近一年涨停 13 次（末日 2026-09-22）· 流通 68.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"兴业科技", code:"002674", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 纺织制造 · 近一年涨停 13 次（末日 2026-08-05）· 流通 63.5 亿", def:false, board:"main"},
      {name:"海欣食品", code:"002702", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 食品加工 · 近一年涨停 14 次（末日 2026-10-08）· 流通 27.8 亿", def:false, board:"main"},
      {name:"ST龙大", code:"002726", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 食品加工 · 近一年涨停 14 次（末日 2026-09-21）· 流通 28.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"庄园牧场", code:"002910", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 饮料乳品 · 近一年涨停 12 次（末日 2026-07-08）· 流通 17.5 亿", def:false, board:"main"},
      {name:"蒙娜丽莎", code:"002918", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 11 次（末日 2026-09-14）· 流通 21.8 亿", def:false, board:"main"},
      {name:"真爱美家", code:"003041", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 18 次（末日 2026-09-18）· 流通 52.4 亿", def:false, board:"main"},
      {name:"*ST尔雅", code:"600107", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 29 次（末日 2026-08-11）· 流通 21.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"浙江东日", code:"600113", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 10 次（末日 2026-08-18）· 流通 117.5 亿", def:false, board:"main"},
      {name:"华升股份", code:"600156", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 纺织制造 · 近一年涨停 14 次（末日 2026-08-06）· 流通 28.9 亿", def:false, board:"main"},
      {name:"莲花控股", code:"600186", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 调味发酵品Ⅱ · 近一年涨停 18 次（末日 2026-09-14）· 流通 186.6 亿", def:false, board:"main"},
      {name:"ST椰岛", code:"600238", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 非白酒 · 近一年涨停 16 次（末日 2026-08-03）· 流通 17.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"中央商场", code:"600280", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 11 次（末日 2026-09-07）· 流通 35.4 亿", def:false, board:"main"},
      {name:"ST美克", code:"600337", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 22 次（末日 2026-08-10）· 流通 52.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST春天", code:"600381", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 食品加工 · 近一年涨停 45 次（末日 2026-10-13）· 流通 24.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"东阳光", code:"600673", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 11 次（末日 2026-08-04）· 流通 878.9 亿", def:false, board:"main"},
      {name:"东百集团", code:"600693", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 23 次（末日 2026-10-13）· 流通 106.9 亿", def:false, board:"main"},
      {name:"*ST高科", code:"600730", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 教育 · 近一年涨停 21 次（末日 2026-08-27）· 流通 49.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"新华百货", code:"600785", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 15 次（末日 2026-09-21）· 流通 35.4 亿", def:false, board:"main"},
      {name:"茂业商业", code:"600828", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 19 次（末日 2026-09-02）· 流通 77.9 亿", def:false, board:"main"},
      {name:"宁波中百", code:"600857", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 11 次（末日 2026-09-21）· 流通 37.3 亿", def:false, board:"main"},
      {name:"百大集团", code:"600865", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 14 次（末日 2026-10-09）· 流通 45.9 亿", def:false, board:"main"},
      {name:"亚泰集团", code:"600881", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 综合Ⅱ · 近一年涨停 12 次（末日 2026-09-18）· 流通 60.1 亿", def:false, board:"main"},
      {name:"国芳集团", code:"601086", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 13 次（末日 2026-10-09）· 流通 87.8 亿", def:false, board:"main"},
      {name:"九牧王", code:"601566", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 15 次（末日 2026-10-09）· 流通 56.2 亿", def:false, board:"main"},
      {name:"奥康国际", code:"603001", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 13 次（末日 2026-10-13）· 流通 47.8 亿", def:false, board:"main"},
      {name:"*ST华鹏", code:"603021", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 39 次（末日 2026-10-09）· 流通 13.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"云中马", code:"603130", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 纺织制造 · 近一年涨停 10 次（末日 2026-08-10）· 流通 50.7 亿", def:false, board:"main"},
      {name:"梦天家居", code:"603216", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 16 次（末日 2026-10-09）· 流通 55.4 亿", def:false, board:"main"},
      {name:"爱丽家居", code:"603221", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 17 次（末日 2026-09-22）· 流通 59.3 亿", def:false, board:"main"},
      {name:"*ST联翔", code:"603272", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 31 次（末日 2026-09-18）· 流通 16.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"金海高科", code:"603311", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家电零部件Ⅱ · 近一年涨停 12 次（末日 2026-09-07）· 流通 56.9 亿", def:false, board:"main"},
      {name:"ST东时", code:"603377", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 教育 · 近一年涨停 14 次（末日 2026-07-03）· 流通 22.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST起步", code:"603557", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 33 次（末日 2026-07-03）· 流通 18.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"春光科技", code:"603657", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家电零部件Ⅱ · 近一年涨停 12 次（末日 2026-09-14）· 流通 46.0 亿", def:false, board:"main"},
      {name:"安记食品", code:"603696", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 调味发酵品Ⅱ · 近一年涨停 19 次（末日 2026-09-07）· 流通 32.3 亿", def:false, board:"main"},
      {name:"天安新材", code:"603725", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 10 次（末日 2026-09-18）· 流通 35.5 亿", def:false, board:"main"},
      {name:"威龙股份", code:"603779", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 非白酒 · 近一年涨停 10 次（末日 2026-07-31）· 流通 27.0 亿", def:false, board:"main"},
      {name:"*ST四通", code:"603838", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 家居用品 · 近一年涨停 16 次（末日 2026-10-09）· 流通 38.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"哈森股份", code:"603958", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 服装家纺 · 近一年涨停 13 次（末日 2026-09-21）· 流通 38.5 亿", def:false, board:"main"},
      {name:"松霖科技", code:"603992", seg:"家电/其他消费", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 家居用品 · 涨停 · 封单 0.34亿 · 成交 1.57亿 · +9.98%（2026-10-12）", def:false, board:"main"},
      {name:"一鸣食品", code:"605179", seg:"食品饮料", note:"原「一年涨停≥10次」池 · 行业 饮料乳品 · 近一年涨停 13 次（末日 2026-09-22）· 流通 93.4 亿", def:false, board:"main"},
      {name:"国光连锁", code:"605188", seg:"家电/其他消费", note:"原「一年涨停≥10次」池 · 行业 一般零售 · 近一年涨停 14 次（末日 2026-10-09）· 流通 70.4 亿", def:false, board:"main"}
    ,
      {name:"华天酒店", code:"000428", seg:"家电/其他消费", note:"涨停 · 封单0.12亿 · 成交1.79亿 · +10.09% · 东财行业 酒店餐饮（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"大连友谊", code:"000679", seg:"家电/其他消费", note:"龙虎榜净买-0.42亿（买0.29亿/卖0.71亿） · 当日-9.75% · 东财行业 一般零售（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"大东方", code:"600327", seg:"家电/其他消费", note:"2连板 · 封单0.11亿 · 成交9.35亿 · +9.98% · 龙虎榜净买1.08亿（买1.68亿/卖0.60亿） · 当日+10.09% · 东财行业 一般零售（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"梦百合", code:"603313", seg:"家电/其他消费", note:"涨停 · 封单0.03亿 · 成交1.41亿 · +9.93% · 东财行业 家居用品（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"三星新材", code:"603578", seg:"家电/其他消费", note:"龙虎榜净买-0.16亿（买0.07亿/卖0.23亿） · 当日-10.00% · 东财行业 家电零部件Ⅱ（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"锦和商管", code:"603682", seg:"家电/其他消费", note:"涨停 · 封单0.22亿 · 成交1.02亿 · +10.03% · 东财行业 一般零售（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"南侨食品", code:"605339", seg:"食品饮料", note:"龙虎榜净买0.25亿（买0.43亿/卖0.19亿） · 当日+10.03% · 东财行业 休闲食品（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
    
      {name:"东方创业", code:"600278", seg:"家电/其他消费", note:"2连板 · 封单0.03亿 · 成交5.92亿 · +9.97% · 龙虎榜净买0.12亿（买0.67亿/卖0.55亿） · 当日+10.05% · 东财行业 贸易Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"上海九百", code:"600838", seg:"家电/其他消费", note:"涨停 · 封单0.03亿 · 成交10.81亿 · +10.05% · 龙虎榜净买-0.30亿（买0.59亿/卖0.89亿） · 当日-9.99% · 东财行业 一般零售（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"日出东方", code:"603366", seg:"家电/其他消费", note:"2连板 · 封单0.45亿 · 成交0.58亿 · +10.01% · 东财行业 厨卫电器（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"青岛食品", code:"001219", seg:"食品饮料", note:"炸板 · 成交10.80亿 · +6.98% · 炸板2次 · 东财行业 休闲食品（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"爱仕达", code:"002403", seg:"家电/其他消费", note:"炸板 · 成交3.24亿 · +5.38% · 炸板1次 · 东财行业 小家电（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"彩虹集团", code:"003023", seg:"家电/其他消费", note:"炸板 · 成交2.70亿 · +9.27% · 炸板7次 · 东财行业 小家电（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"亚振家居", code:"603389", seg:"家电/其他消费", note:"涨停 · 封单0.01亿 · 成交3.14亿 · +10.00% · 东财行业 家居用品（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"来伊份", code:"603777", seg:"食品饮料", note:"炸板 · 成交4.79亿 · +3.13% · 炸板1次 · 东财行业 休闲食品（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 半导体设计（2026-08 新增：与半导体设备材料互补，覆盖 SoC/模拟/功率/CIS/射频） ============
  chips: {
    label: "🔧 半导体设计",
    segOrder: ["SoC/MCU", "模拟芯片", "功率半导体", "射频/连接", "CIS/分立"],
    stocks: [
      // —— 默认 12 只（全部可交易） ——
      {name:"豪威集团", code:"603501", seg:"CIS/分立", note:"CIS 图像传感器全球前三", def:true},
      {name:"圣邦股份", code:"300661", seg:"模拟芯片", note:"模拟芯片龙头，料号丰富", def:true},
      {name:"士兰微", code:"600460", seg:"功率半导体", note:"功率 IDM，12 寸产线", def:true},
      {name:"斯达半导", code:"603290", seg:"功率半导体", note:"IGBT 龙头，车规+光储", def:true},
      {name:"新洁能", code:"605111", seg:"功率半导体", note:"功率 MOSFET/IGBT", def:true},
      {name:"扬杰科技", code:"300373", seg:"功率半导体", note:"功率二极管/器件全品类", def:true},
      {name:"捷捷微电", code:"300623", seg:"功率半导体", note:"功率半导体，晶闸管龙头", def:true},
      {name:"卓胜微", code:"300782", seg:"射频/连接", note:"射频前端龙头", def:true},
      {name:"信维通信", code:"300136", seg:"射频/连接", note:"天线/射频器件，苹果链", def:true},
      {name:"中颖电子", code:"300327", seg:"SoC/MCU", note:"MCU 龙头，家电/锂电管理", def:true},
      {name:"国民技术", code:"300077", seg:"SoC/MCU", note:"安全芯片+MCU", def:true},
      {name:"三安光电", code:"600703", seg:"CIS/分立", note:"化合物半导体(碳化硅/氮化镓)", def:true},
      // —— 备选池（可交易） ——
      {name:"上海贝岭", code:"600171", seg:"模拟芯片", note:"模拟/电源管理，华大半导体系", def:false},
      {name:"富满微", code:"300671", seg:"模拟芯片", note:"电源管理+射频", def:false},
      {name:"华微电子", code:"600360", seg:"功率半导体", note:"功率半导体 IDM", def:false},
      {name:"台基股份", code:"300046", seg:"功率半导体", note:"晶闸管/功率器件", def:false},
      // —— 备选池（科创板龙头，是否显示由看板里「按用户隔离」的科创板开关决定） ——
      {name:"晶晨股份", code:"688099", seg:"SoC/MCU", note:"机顶盒/智能座舱 SoC(科创板)", def:false},
      {name:"国芯科技", code:"688262", seg:"SoC/MCU", note:"嵌入式 CPU 内核(科创板)", def:false},
      {name:"乐鑫科技", code:"688018", seg:"SoC/MCU", note:"WiFi MCU 全球龙头(科创板)", def:false},
      {name:"翱捷科技", code:"688220", seg:"SoC/MCU", note:"蜂窝基带/SoC(科创板)", def:false},
      {name:"思瑞浦", code:"688536", seg:"模拟芯片", note:"信号链模拟龙头(科创板)", def:false},
      {name:"纳芯微", code:"688052", seg:"模拟芯片", note:"车规模拟芯片(科创板)", def:false},
      {name:"艾为电子", code:"688798", seg:"模拟芯片", note:"音频/电源管理 IC(科创板)", def:false},
      {name:"时代电气", code:"688187", seg:"功率半导体", note:"IGBT 轨交+新能源(科创板)", def:false},
      {name:"华润微", code:"688396", seg:"功率半导体", note:"功率 IDM 龙头(科创板)", def:false},
      // —— 2026-09 补充：芯片设计小盘弹性标的（原池以中大盘为主） ——
      {name:"全志科技", code:"300458", seg:"SoC/MCU", note:"端侧 AI SoC（智能硬件/机器人）[弹性]", def:true},
      {name:"东软载波", code:"300183", seg:"SoC/MCU", note:"MCU+电力线载波，小盘[弹性]", def:true},
      {name:"晓程科技", code:"300139", seg:"SoC/MCU", note:"电力线载波芯片，超小盘[弹性]", def:true},
      {name:"综艺股份", code:"600770", seg:"SoC/MCU", note:"芯片+光伏双题材，小盘[弹性]", def:false},
      {name:"大唐电信", code:"600198", seg:"SoC/MCU", note:"安全芯片/特种通信，题材弹性", def:false},
      // —— 科创板补缺（需交易权限） ——
      {name:"南芯科技", code:"688484", seg:"模拟芯片", note:"电源管理/快充芯片龙头(科创板)", def:false},
      {name:"芯朋微", code:"688508", seg:"模拟芯片", note:"电源管理芯片(科创板)", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"康强电子", code:"002119", seg:"SoC/MCU", note:"原「一年涨停≥10次」池 · 行业 半导体 · 近一年涨停 13 次（末日 2026-09-24）· 流通 87.9 亿", def:false, board:"main"},
      {name:"大为股份", code:"002213", seg:"SoC/MCU", note:"原「一年涨停≥10次」池 · 行业 半导体 · 近一年涨停 18 次（末日 2026-09-15）· 流通 53.0 亿", def:false, board:"main"},
      {name:"金海通", code:"603061", seg:"SoC/MCU", note:"原「一年涨停≥10次」池 · 行业 半导体 · 近一年涨停 18 次（末日 2026-08-05）· 流通 252.3 亿", def:false, board:"main"},
      {name:"诚邦股份", code:"603316", seg:"SoC/MCU", note:"原「一年涨停≥10次」池 · 行业 半导体 · 近一年涨停 16 次（末日 2026-09-21）· 流通 36.9 亿", def:false, board:"main"}
    ,
      {name:"托伦斯", code:"301583", seg:"SoC/MCU", note:"龙虎榜净买-0.72亿（买1.97亿/卖2.69亿） · 当日+11.04% · 东财行业 半导体（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"博通集成", code:"603068", seg:"SoC/MCU", note:"涨停 · 封单0.70亿 · 成交5.36亿 · +9.99% · 东财行业 半导体（自动补链 2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-05"}
    ,
      {name:"领先股份", code:"603991", seg:"SoC/MCU", note:"龙虎榜净买0.07亿（买0.76亿/卖0.68亿） · 当日+3.86% · 东财行业 半导体（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 通信/5G（2026-08 新增：运营商+主设备+光缆，5G-A/算力网络主线） ============
  telecom: {
    label: "📡 通信/5G",
    segOrder: ["运营商", "主设备/基站", "光缆/网络设备", "通信服务/物联网"],
    stocks: [
      // —— 默认 11 只（全部可交易） ——
      {name:"中国移动", code:"600941", seg:"运营商", note:"运营商龙头，算力+高股息", def:true},
      {name:"中国电信", code:"601728", seg:"运营商", note:"云网融合，天翼云", def:true},
      {name:"中国联通", code:"600050", seg:"运营商", note:"混改先锋，算网协同", def:true},
      {name:"中兴通讯", code:"000063", seg:"主设备/基站", note:"主设备商龙头，5G-A/算力", def:true},
      {name:"海能达", code:"002583", seg:"主设备/基站", note:"专网通信龙头", def:true},
      {name:"武汉凡谷", code:"002194", seg:"主设备/基站", note:"射频滤波器，5G/5G-A 基站", def:false},
      {name:"通宇通讯", code:"002792", seg:"主设备/基站", note:"基站天线龙头", def:false},
      {name:"亨通光电", code:"600487", seg:"光缆/网络设备", note:"光纤光缆+海缆+算力互联", def:true},
      {name:"中天科技", code:"600522", seg:"光缆/网络设备", note:"光缆+海缆+新能源", def:true},
      {name:"长飞光纤", code:"601869", seg:"光缆/网络设备", note:"光纤预制棒全球龙头", def:true},
      {name:"移远通信", code:"603236", seg:"通信服务/物联网", note:"物联网模组全球龙头", def:true},
      {name:"广和通", code:"300638", seg:"通信服务/物联网", note:"物联网模组+AI 模组", def:true},
      {name:"梦网科技", code:"002123", seg:"通信服务/物联网", note:"5G 消息/富媒体通信", def:true},
      // —— 备选池 ——
      {name:"通鼎互联", code:"002491", seg:"光缆/网络设备", note:"光纤光缆+通信运营；股性29[高弹性]", def:true},
      {name:"永鼎股份", code:"600105", seg:"光缆/网络设备", note:"光缆+超导+汽车线束；股性17.1[高弹性]", def:true},
      {name:"特发信息", code:"000070", seg:"光缆/网络设备", note:"光通信+军工信息化", def:false},
      {name:"美格智能", code:"002881", seg:"通信服务/物联网", note:"智能模组+AIoT；股性20[高弹性]", def:true},
      {name:"日海智能", code:"002313", seg:"通信服务/物联网", note:"通信设备+物联网", def:false},
      {name:"初灵信息", code:"300250", seg:"通信服务/物联网", note:"边缘计算+接入网", def:false},
      {name:"震有科技", code:"688418", seg:"主设备/基站", note:"专网/卫星通信设备(科创板)", def:false},
      {name:"信科移动", code:"688387", seg:"主设备/基站", note:"5G 主设备央企(科创板)", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"国安股份", code:"000839", seg:"运营商", note:"原「一年涨停≥10次」池 · 行业 通信服务 · 近一年涨停 11 次（末日 2026-09-14）· 流通 110.9 亿", def:false, board:"main"},
      {name:"中嘉博创", code:"000889", seg:"运营商", note:"原「一年涨停≥10次」池 · 行业 通信服务 · 近一年涨停 19 次（末日 2026-07-21）· 流通 31.1 亿", def:false, board:"main"},
      {name:"汇绿生态", code:"001267", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 23 次（末日 2026-09-07）· 流通 185.0 亿", def:false, board:"main"},
      {name:"世嘉科技", code:"002796", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 17 次（末日 2026-09-17）· 流通 53.5 亿", def:false, board:"main"},
      {name:"铭普光磁", code:"002902", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 13 次（末日 2026-09-11）· 流通 44.3 亿", def:false, board:"main"},
      {name:"润建股份", code:"002929", seg:"运营商", note:"原「一年涨停≥10次」池 · 行业 通信服务 · 近一年涨停 12 次（末日 2026-08-04）· 流通 92.7 亿", def:false, board:"main"},
      {name:"中瓷电子", code:"003031", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 18 次（末日 2026-09-16）· 流通 494.9 亿", def:false, board:"main"},
      {name:"阿莱德", code:"301419", seg:"主设备/基站", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 通信设备 · 涨停 · 封单 0.36亿 · 成交 4.22亿 · +20.00%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"ST信通", code:"600289", seg:"运营商", note:"原「一年涨停≥10次」池 · 行业 通信服务 · 近一年涨停 17 次（末日 2026-07-23）· 流通 27.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"长江通信", code:"600345", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 17 次（末日 2026-09-07）· 流通 92.4 亿", def:false, board:"main"},
      {name:"华脉科技", code:"603042", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 15 次（末日 2026-10-13）· 流通 33.6 亿", def:false, board:"main"},
      {name:"共进股份", code:"603118", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 14 次（末日 2026-09-18）· 流通 111.6 亿", def:false, board:"main"},
      {name:"鼎信通讯", code:"603421", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 12 次（末日 2026-09-11）· 流通 40.0 亿", def:false, board:"main"},
      {name:"瑞斯康达", code:"603803", seg:"主设备/基站", note:"原「一年涨停≥10次」池 · 行业 通信设备 · 近一年涨停 18 次（末日 2026-09-23）· 流通 44.5 亿", def:false, board:"main"}
    ,
    
      {name:"宇特光电", code:"920157", seg:"主设备/基站", note:"龙虎榜净买-0.07亿（买0.15亿/卖0.22亿） · 当日-6.22% · 东财行业 通信设备（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"bj", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"东方通信", code:"600776", seg:"主设备/基站", note:"涨停 · 封单0.04亿 · 成交4.01亿 · +9.99% · 东财行业 通信设备（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 游戏/传媒（2026-08 新增：中报业绩验证+AI应用落地，游戏板块获业绩验证） ============
  game: {
    label: "🎮 游戏/传媒",
    segOrder: ["游戏-研发/发行", "游戏-平台/运营", "影视/动漫", "广告/营销/媒体", "数字阅读/出版"],
    stocks: [
      // —— 默认 22 只（全部可交易） ——
      {name:"三七互娱", code:"002555", seg:"游戏-研发/发行", note:"游戏发行龙头，出海+高分红", def:true},
      {name:"世纪华通", code:"002602", seg:"游戏-研发/发行", note:"传奇IP+点点互动出海", def:true},
      {name:"恺英网络", code:"002517", seg:"游戏-研发/发行", note:"传奇/奇迹类游戏，高分红", def:true},
      {name:"巨人网络", code:"002558", seg:"游戏-研发/发行", note:"征途IP+AI 游戏，H1 净利+176%、提高分红", def:true},
      {name:"完美世界", code:"002624", seg:"游戏-研发/发行", note:"端游/手游+影视双主业", def:true},
      {name:"吉比特", code:"603444", seg:"游戏-研发/发行", note:"《问道》精品化，高分红", def:true},
      {name:"神州泰岳", code:"300002", seg:"游戏-研发/发行", note:"游戏出海+AI 应用", def:true},
      {name:"姚记科技", code:"002605", seg:"游戏-平台/运营", note:"棋牌游戏+扑克牌", def:true},
      {name:"盛天网络", code:"300494", seg:"游戏-平台/运营", note:"网吧平台+电竞", def:true},
      {name:"电魂网络", code:"603258", seg:"游戏-平台/运营", note:"《梦三国》端游电竞", def:true},
      {name:"光线传媒", code:"300251", seg:"影视/动漫", note:"动画电影龙头(哪吒系列)，IP 储备", def:true},
      {name:"儒意电影", code:"002739", seg:"影视/动漫", note:"院线龙头，票房复苏受益", def:true},
      {name:"中国电影", code:"600977", seg:"影视/动漫", note:"央企发行+出品", def:true},
      {name:"华策影视", code:"300133", seg:"影视/动漫", note:"剧集龙头，短剧布局", def:true},
      {name:"奥飞娱乐", code:"002292", seg:"影视/动漫", note:"动漫IP+潮玩玩具", def:true},
      {name:"分众传媒", code:"002027", seg:"广告/营销/媒体", note:"电梯广告龙头，高分红", def:true},
      {name:"蓝色光标", code:"300058", seg:"广告/营销/媒体", note:"AI 营销龙头，出海", def:true},
      {name:"易点天下", code:"301171", seg:"广告/营销/媒体", note:"AI 营销出海；⚠️H1 增收不增利(净利-45%)", def:true},
      {name:"三人行", code:"605168", seg:"广告/营销/媒体", note:"整合营销，汽车/快消客户", def:true},
      {name:"视觉中国", code:"000681", seg:"广告/营销/媒体", note:"图片版权平台，AI 素材", def:true},
      {name:"中文在线", code:"300364", seg:"数字阅读/出版", note:"网文 IP+AI 短剧", def:true},
      {name:"掌阅科技", code:"603533", seg:"数字阅读/出版", note:"数字阅读龙头，AI 阅读", def:true},
      // —— 备选池 ——
      {name:"汤姆猫", code:"300459", seg:"游戏-研发/发行", note:"IP 游戏+AI 陪伴应用", def:false},
      {name:"冰川网络", code:"300533", seg:"游戏-研发/发行", note:"放置类游戏出海", def:false},
      {name:"天娱数科", code:"002354", seg:"游戏-研发/发行", note:"原天神娱乐，转型 AI 数字科技（虚拟数字人/数字营销+游戏），业绩扭亏；AI 应用题材", def:false},
      {name:"顺网科技", code:"300113", seg:"游戏-平台/运营", note:"网吧/电竞平台", def:false},
      {name:"宝通科技", code:"300031", seg:"游戏-平台/运营", note:"游戏出海+工业互联网", def:false},
      {name:"上海电影", code:"601595", seg:"影视/动漫", note:"上影 IP+影院；股性24.4[高弹性]", def:true},
      {name:"博纳影业", code:"001330", seg:"影视/动漫", note:"主旋律电影出品；股性28.6[高弹性]", def:true},
      {name:"ST华谊", code:"300027", seg:"影视/动漫", note:"老牌影视，实景娱乐；股性16.4[高弹性]", def:true},
      {name:"芒果超媒", code:"300413", seg:"影视/动漫", note:"长视频平台龙头(芒果TV)，会员+广告+内容制作，湖南广电系；AI 内容/短剧布局", def:false},
      {name:"省广集团", code:"002400", seg:"广告/营销/媒体", note:"广告营销，数字营销", def:false},
      {name:"利欧股份", code:"002131", seg:"广告/营销/媒体", note:"数字营销+泵业", def:false},
      {name:"人民网", code:"603000", seg:"广告/营销/媒体", note:"央媒+数据要素", def:false},
      {name:"新华网", code:"603888", seg:"广告/营销/媒体", note:"央媒+AI 内容", def:false},
      {name:"值得买", code:"300785", seg:"广告/营销/媒体", note:"内容电商导购", def:false},
      {name:"凤凰传媒", code:"601928", seg:"数字阅读/出版", note:"出版发行龙头，高分红", def:false},
      {name:"平治信息", code:"300571", seg:"数字阅读/出版", note:"数字阅读+通信", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"新华传媒", code:"600825", seg:"数字阅读/出版", note:"上海报业旗下图书发行/媒体", def:false},
      {name:"新华文轩", code:"601811", seg:"数字阅读/出版", note:"四川出版发行龙头，教育出版+发行", def:false},
      {name:"内蒙新华", code:"603230", seg:"数字阅读/出版", note:"内蒙古出版发行（教材教辅）", def:false},
      {name:"龙版传媒", code:"605577", seg:"数字阅读/出版", note:"黑龙江出版发行（教材教辅）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"ST华闻", code:"000793", seg:"数字阅读/出版", note:"原「一年涨停≥10次」池 · 行业 出版 · 近一年涨停 12 次（末日 2026-06-04）· 流通 52.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"欢瑞世纪", code:"000892", seg:"影视/动漫", note:"原「一年涨停≥10次」池 · 行业 影视院线 · 近一年涨停 28 次（末日 2026-10-12）· 流通 36.5 亿", def:false, board:"main"},
      {name:"三柏硕", code:"001300", seg:"影视/动漫", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 文娱用品 · 机构1席 · 净买 -0.09亿（买 0.09亿 / 卖 0.18亿）· 当日 -9.89%（2026-10-12）", def:false, board:"main"},
      {name:"粤 传 媒", code:"002181", seg:"数字阅读/出版", note:"原「一年涨停≥10次」池 · 行业 出版 · 近一年涨停 20 次（末日 2026-10-09）· 流通 110.8 亿", def:false, board:"main"},
      {name:"新 华 都", code:"002264", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 广告营销 · 近一年涨停 11 次（末日 2026-10-12）· 流通 51.9 亿", def:false, board:"main"},
      {name:"慈文传媒", code:"002343", seg:"影视/动漫", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 影视院线 · 2连板 · 封单 1.42亿 · 成交 1.89亿 · +10.03%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"高乐股份", code:"002348", seg:"影视/动漫", note:"原「一年涨停≥10次」池 · 行业 文娱用品 · 近一年涨停 12 次（末日 2026-08-05）· 流通 87.9 亿", def:false, board:"main"},
      {name:"珠江钢琴", code:"002678", seg:"影视/动漫", note:"原「一年涨停≥10次」池 · 行业 文娱用品 · 近一年涨停 10 次（末日 2026-04-13）· 流通 61.0 亿", def:false, board:"main"},
      {name:"天地在线", code:"002995", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 广告营销 · 近一年涨停 18 次（末日 2026-07-28）· 流通 22.0 亿", def:false, board:"main"},
      {name:"果麦文化", code:"301052", seg:"数字阅读/出版", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 出版 · 涨停 · 封单 0.53亿 · 成交 5.84亿 · +20.01%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"天下秀", code:"600556", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 广告营销 · 近一年涨停 10 次（末日 2026-08-05）· 流通 90.8 亿", def:false, board:"main"},
      {name:"广电网络", code:"600831", seg:"影视/动漫", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电视广播Ⅱ · 涨停 · 封单 0.68亿 · 成交 1.54亿 · +10.14%（2026-10-12）", def:false, board:"main"},
      {name:"浙文互联", code:"600986", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 广告营销 · 近一年涨停 11 次（末日 2026-07-31）· 流通 108.7 亿", def:false, board:"main"},
      {name:"吉视传媒", code:"601929", seg:"影视/动漫", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 电视广播Ⅱ · 2连板 · 封单 0.99亿 · 成交 13.96亿 · +10.00%（2026-10-12）", def:false, board:"main"},
      {name:"新经典", code:"603096", seg:"数字阅读/出版", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 出版 · 2连板 · 封单 1.32亿 · 成交 0.71亿 · +9.98%（2026-10-12）", def:false, board:"main"},
      {name:"风语筑", code:"603466", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 数字媒体 · 近一年涨停 14 次（末日 2026-10-13）· 流通 80.7 亿", def:false, board:"main"},
      {name:"引力传媒", code:"603598", seg:"广告/营销/媒体", note:"原「一年涨停≥10次」池 · 行业 广告营销 · 近一年涨停 16 次（末日 2026-09-29）· 流通 53.8 亿", def:false, board:"main"},
      {name:"舒华体育", code:"605299", seg:"影视/动漫", note:"原「一年涨停≥10次」池 · 行业 文娱用品 · 近一年涨停 15 次（末日 2026-07-23）· 流通 50.8 亿", def:false, board:"main"}
    ,
      {name:"福石控股", code:"300071", seg:"广告/营销/媒体", note:"涨停 · 封单0.20亿 · 成交12.20亿 · +20.05% · 东财行业 广告营销（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"文投控股", code:"600715", seg:"游戏-研发/发行", note:"涨停 · 封单0.06亿 · 成交10.87亿 · +10.21% · 东财行业 游戏Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"大晟文化", code:"600892", seg:"游戏-研发/发行", note:"涨停 · 封单0.01亿 · 成交9.69亿 · +9.94% · 龙虎榜净买-0.54亿（买0.52亿/卖1.06亿） · 当日-9.92% · 东财行业 游戏Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"思美传媒", code:"002712", seg:"广告/营销/媒体", note:"炸板 · 成交9.79亿 · -1.51% · 炸板1次 · 东财行业 广告营销（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"城市传媒", code:"600229", seg:"数字阅读/出版", note:"炸板 · 成交4.91亿 · -2.34% · 炸板1次 · 东财行业 出版（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"浙文影业", code:"601599", seg:"影视/动漫", note:"影视/传媒（东财行业仍标纺织制造；人工归链 2026-11-06）", def:false, board:"main"}
    ,
      {name:"金逸影视", code:"002905", seg:"影视/动漫", note:"炸板 · 成交1.27亿 · -0.24% · 炸板1次 · 东财行业 影视院线（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 航运/港口（2026-09 独立：从能源链拆出，BDI创近9月新高+油运景气，与能源/大宗联动） ============
  shipping: {
    label: "🚢 航运/港口",
    segOrder: ["集运/港口", "油运/能源运输", "干散货/特种"],
    stocks: [
      // —— 默认 8 只（全部可交易） ——
      {name:"中远海控", code:"601919", seg:"集运/港口", note:"集运龙头，运价弹性+高分红", def:true},
      {name:"上港集团", code:"600018", seg:"集运/港口", note:"港口龙头，集装箱吞吐量全球第一", def:true},
      {name:"宁波港", code:"601018", seg:"集运/港口", note:"宁波舟山港，集装箱+散货", def:true},
      {name:"招商港口", code:"001872", seg:"集运/港口", note:"港口运营平台，全球布局", def:true},
      {name:"中远海能", code:"600026", seg:"油运/能源运输", note:"原油运输龙头，VLCC 运价弹性", def:true},
      {name:"招商轮船", code:"601872", seg:"油运/能源运输", note:"油运+干散货+集运多元平台", def:true},
      {name:"招商南油", code:"601975", seg:"油运/能源运输", note:"成品油运，外贸景气弹性", def:true},
      {name:"中远海特", code:"600428", seg:"干散货/特种", note:"特种船运输(半潜/纸浆/多用途)", def:true},
      // —— 备选池 ——
      {name:"青岛港", code:"601298", seg:"集运/港口", note:"青岛港，干散+集装箱", def:false},
      {name:"海通发展", code:"603162", seg:"干散货/特种", note:"干散货运输(近期涨停)；股性33.7[高弹性]", def:true},
      {name:"凤凰航运", code:"000520", seg:"干散货/特种", note:"内河/沿海干散货(近期涨停)", def:false}
    ]
  },
  // ============ 软件/数据云（2026-09 独立：Snowflake/Palantir 大涨映射，AI 从硬件扩散到软件层） ============
  software: {
    label: "💻 软件/数据云",
    segOrder: ["数据库/大数据", "AI应用/办公", "数据分析/数据要素", "金融IT/行业软件"],
    stocks: [
      // —— 默认 15 只（可交易） ——
      {name:"太极股份", code:"002368", seg:"数据库/大数据", note:"人大金仓国产数据库+电科系信创", def:true},
      {name:"海量数据", code:"603138", seg:"数据库/大数据", note:"数据库产品+服务(对标 Snowflake)", def:true},
      {name:"东方国信", code:"300166", seg:"数据库/大数据", note:"大数据平台龙头", def:true},
      {name:"中国软件", code:"600536", seg:"数据库/大数据", note:"麒麟 OS+信创国家队", def:true},
      {name:"润和软件", code:"300339", seg:"数据库/大数据", note:"鸿蒙生态+开源鸿蒙(2026-09 从⚡并入)", def:true},
      {name:"诚迈科技", code:"300598", seg:"数据库/大数据", note:"统信 UOS 信创 OS(2026-09 从⚡并入)", def:true},
      {name:"用友网络", code:"600588", seg:"AI应用/办公", note:"云 ERP+AI，企业软件龙头", def:true},
      {name:"泛微网络", code:"603039", seg:"AI应用/办公", note:"OA 协同/工作流(对标 ServiceNow)", def:true},
      {name:"万兴科技", code:"300624", seg:"AI应用/办公", note:"AI 创意软件出海", def:true},
      {name:"昆仑万维", code:"300418", seg:"AI应用/办公", note:"天工大模型+AI 应用", def:true},
      {name:"科大讯飞", code:"002230", seg:"AI应用/办公", note:"AI 平台龙头，星火大模型", def:true},
      {name:"鼎捷数智", code:"300378", seg:"AI应用/办公", note:"AI ERP 业绩王，H1 净利+318.5%、AI 签约近2亿", def:true},
      {name:"深信服", code:"300454", seg:"AI应用/办公", note:"AI 安全+Agent，网络安全 AI 化核心", def:true},
      {name:"广联达", code:"002410", seg:"AI应用/办公", note:"建筑数字化 AI(造价+施工)，业绩修复", def:true},
      {name:"能科科技", code:"603859", seg:"AI应用/办公", note:"AI 业务占比近 40%，成长拐点确立", def:true},
      {name:"壹网壹创", code:"300792", seg:"AI应用/办公", note:"电商服务+AI 营销，AI 应用弹性", def:true},
      {name:"拓尔思", code:"300229", seg:"数据分析/数据要素", note:"政务大数据+AI(对标 Palantir)", def:true},
      {name:"国投智能", code:"300188", seg:"数据分析/数据要素", note:"大数据分析+AI 取证(对标 Palantir)", def:true},
      {name:"每日互动", code:"300766", seg:"数据分析/数据要素", note:"数据智能/用户画像", def:true},
      {name:"*ST易录", code:"300212", seg:"数据分析/数据要素", note:"数据湖/超级存储，数据要素运营", def:true},
      {name:"恒生电子", code:"600570", seg:"金融IT/行业软件", note:"金融 IT 龙头", def:true},
      {name:"同花顺", code:"300033", seg:"金融IT/行业软件", note:"金融信息+AI，交投弹性", def:true},
      // —— 备选池 ——
      {name:"深桑达A", code:"000032", seg:"数据分析/数据要素", note:"中国电子云+数据要素", def:false},
      {name:"人民网", code:"603000", seg:"数据分析/数据要素", note:"数据要素+央媒", def:false},
      {name:"三六零", code:"601360", seg:"AI应用/办公", note:"安全+AI 大模型", def:false},
      {name:"云赛智联", code:"600602", seg:"数据分析/数据要素", note:"上海数据服务", def:false},
      {name:"金证股份", code:"600446", seg:"金融IT/行业软件", note:"金融 IT(证券核心系统)", def:false},
      {name:"顶点软件", code:"603383", seg:"金融IT/行业软件", note:"证券 IT 龙头", def:false},
      {name:"指南针", code:"300803", seg:"金融IT/行业软件", note:"证券软件+金融信息", def:false},
      {name:"达梦数据", code:"688692", seg:"数据库/大数据", note:"国产数据库一哥(科创板)", def:false},
      {name:"星环科技", code:"688031", seg:"数据库/大数据", note:"大数据+AI 数据云(科创板)", def:false},
      {name:"金山办公", code:"688111", seg:"AI应用/办公", note:"WPS AI 办公(科创板)", def:false},
      {name:"中望软件", code:"688083", seg:"金融IT/行业软件", note:"工业软件(CAD/CAM)国产替代(科创板)", def:false},
      {name:"中科星图", code:"688568", seg:"数据分析/数据要素", note:"数字地球/卫星遥感(AI+空天)(科创板)", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"海峡创新", code:"300300", seg:"金融IT/行业软件", note:"智慧城市/医疗信息化（原汉鼎宇佑）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"美利云", code:"000815", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 19 次（末日 2026-08-04）· 流通 97.5 亿", def:false, board:"main"},
      {name:"鸿博股份", code:"002229", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 10 次（末日 2026-08-28）· 流通 49.7 亿", def:false, board:"main"},
      {name:"达实智能", code:"002421", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 16 次（末日 2026-08-12）· 流通 67.8 亿", def:false, board:"main"},
      {name:"榕基软件", code:"002474", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 14 次（末日 2026-08-10）· 流通 35.5 亿", def:false, board:"main"},
      {name:"德生科技", code:"002908", seg:"数据库/大数据", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 IT服务Ⅱ · 涨停 · 封单 0.22亿 · 成交 2.33亿 · +10.01%（2026-10-12）", def:false, board:"main"},
      {name:"直真科技", code:"003007", seg:"金融IT/行业软件", note:"原「一年涨停≥10次」池 · 行业 软件开发 · 近一年涨停 13 次（末日 2026-07-01）· 流通 28.4 亿", def:false, board:"main"},
      {name:"华胜天成", code:"600410", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 12 次（末日 2026-09-11）· 流通 148.4 亿", def:false, board:"main"},
      {name:"大位科技", code:"600589", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 13 次（末日 2026-09-02）· 流通 102.8 亿", def:false, board:"main"},
      {name:"中安科", code:"600654", seg:"金融IT/行业软件", note:"原「一年涨停≥10次」池 · 行业 软件开发 · 近一年涨停 10 次（末日 2026-08-28）· 流通 71.2 亿", def:false, board:"main"},
      {name:"奥瑞德", code:"600666", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 14 次（末日 2026-08-04）· 流通 80.8 亿", def:false, board:"main"},
      {name:"*ST实达", code:"600734", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 19 次（末日 2026-09-09）· 流通 39.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST网达", code:"603189", seg:"金融IT/行业软件", note:"原「一年涨停≥10次」池 · 行业 软件开发 · 近一年涨停 11 次（末日 2026-10-08）· 流通 27.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"多伦科技", code:"603528", seg:"金融IT/行业软件", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 软件开发 · 涨停 · 封单 0.46亿 · 成交 1.06亿 · +9.98%（2026-10-12）", def:false, board:"main"},
      {name:"南威软件", code:"603636", seg:"数据库/大数据", note:"原「一年涨停≥10次」池 · 行业 IT服务Ⅱ · 近一年涨停 10 次（末日 2026-09-29）· 流通 45.7 亿", def:false, board:"main"},
      {name:"博汇科技", code:"688004", seg:"数据库/大数据", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 IT服务Ⅱ · 涨停 · 封单 0.28亿 · 成交 4.10亿 · +20.01%（2026-10-12）", def:false, board:"star"}
    ,
      {name:"麦迪科技", code:"603990", seg:"金融IT/行业软件", note:"涨停 · 封单0.43亿 · 成交5.46亿 · +9.99% · 东财行业 软件开发（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"品茗科技", code:"688109", seg:"金融IT/行业软件", note:"涨停 · 封单0.04亿 · 成交1.87亿 · +19.99% · 东财行业 软件开发（自动补链 2026-11-06）", def:false, board:"star", auto:"chainfill", added:"2026-11-06"},
      {name:"品高股份", code:"688227", seg:"数据库/大数据", note:"龙虎榜净买0.32亿（买1.24亿/卖0.92亿） · 当日+16.87% · 东财行业 IT服务Ⅱ（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"star", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"城地香江", code:"603887", seg:"数据库/大数据", note:"炸板 · 成交5.34亿 · -2.56% · 炸板1次 · 东财行业 IT服务Ⅱ（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 固态电池（2026-09 新增：产业化验证期，默认自选按"股性=弹性"优先） ============
  solid: {
    label: "🔋 固态电池",
    segOrder: ["电解质材料", "正负极/隔膜", "电池/电芯", "设备/其他"],
    stocks: [
      // —— 2026-09 重构：只保留"有明确固态业务/材料卡位"的标的（原 32 只中 14 只仅有锂电主业、note 无固态内容，已移出并保留在锂电产业链）——
      // —— 默认自选（按股性优先：数值为 30/60 日股性评分） ——
      {name:"有研新材", code:"600206", seg:"电解质材料", note:"固态增量：固态电池材料/高纯金属靶材（主业半导体靶材）；股性107.8[w=3 三窗口一致][高弹性]", def:true},
      {name:"多氟多", code:"002407", seg:"电解质材料", note:"固态增量：LiFSI/固态电解质布局（主业六氟磷酸锂，属液态阵营，注意技术替代风险）；股性73.4[w=3]", def:true},
      {name:"东方锆业", code:"002167", seg:"电解质材料", note:"固态增量：氧化锆/锆制品=氧化物固态电解质核心原料；股性69.9[w=2] 换手12.5%", def:true},
      {name:"三祥新材", code:"603663", seg:"电解质材料", note:"固态增量：锆基固态电解质材料（氧化锆龙头）；股性55.3[w=3]", def:true},
      {name:"金龙羽", code:"002882", seg:"电池/电芯", note:"固态增量：清陶系固态电池中试线（纯正题材标的）；股性51.6[高弹性]", def:true},
      {name:"星源材质", code:"300568", seg:"正负极/隔膜", note:"固态增量：固态电解质膜（主业隔膜双雄，海外占比提升）；股性45.5", def:true},
      {name:"中欣氟材", code:"002915", seg:"电解质材料", note:"固态增量：含氟精细化学品（电解质原料）；股性43.8", def:true},
      {name:"新宙邦", code:"300037", seg:"电解质材料", note:"固态增量：硫化物/氧化物固态电解质布局（主业电解液+氟化工）；股性42.1", def:true},
      {name:"上海洗霸", code:"603200", seg:"电解质材料", note:"固态增量：硫化锂/固态电解质中试突破；股性39.8 近8日涨停", def:true},
      {name:"联创股份", code:"300343", seg:"电解质材料", note:"固态增量：PVDF+固态电解质相关材料；股性33.1", def:true},
      // —— 备选池（大市值龙头/弱关联，仅作对照） ——
      {name:"雄韬股份", code:"002733", seg:"电池/电芯", note:"固态增量：燃料电池+固态电池布局（仍在布局期，弱关联）；股性34.1", def:false},
      {name:"恩捷股份", code:"002812", seg:"正负极/隔膜", note:"固态增量：固态膜布局（主业湿法隔膜全球龙头）；股性27.2", def:false},
      {name:"赣锋锂业", code:"002460", seg:"电池/电芯", note:"固态增量：赣锋锂电固态电池中试（主业锂盐+锂矿一体化）；股性24.1", def:false},
      {name:"瑞泰新材", code:"301238", seg:"电解质材料", note:"固态增量：双三氟甲基磺酰亚胺锂 LiTFSI（固态电解质关键锂盐）；股性20.1", def:false},
      {name:"先导智能", code:"300450", seg:"设备/其他", note:"固态增量：固态电池整线设备龙头（主业锂电设备全球龙头）；股性17.7", def:false},
      {name:"当升科技", code:"300073", seg:"正负极/隔膜", note:"固态增量：固态电解质卡位（主业三元正极龙头）；股性16.3", def:false},
      {name:"宁德时代", code:"300750", seg:"电池/电芯", note:"固态增量：凝聚态电池/硫化物固态研发龙头（全球装机第一，弹性低作锚定）；股性14.3", def:false},
      {name:"国轩高科", code:"002074", seg:"电池/电芯", note:"固态增量：半固态电池中试（大众入股）；股性12.1", def:false}
    ]
  },
  // ============ 培育钻石/超硬材料（2026-09 新增：金刚石散热"从0到1"，默认自选按"股性=弹性"优先） ============
  diamond: {
    label: "💎 培育钻石/超硬材料",
    segOrder: ["超硬材料/金刚石", "培育钻石", "金刚石散热", "珠宝零售/下游"],
    stocks: [
      // —— 默认自选（弹性优先：股性普遍高于其他板块） ——
      {name:"中石科技", code:"300684", seg:"金刚石散热", note:"导热/散热材料，AI服务器+金刚石散热；股性40.4[全库最高弹性]", def:true},
      {name:"黄河旋风", code:"600172", seg:"超硬材料/金刚石", note:"人造金刚石龙头，金刚石散热题材；股性32.5[高弹性]；9/14主力+15.1亿", def:true},
      {name:"四方达", code:"300179", seg:"超硬材料/金刚石", note:"复合超硬材料，油气/刀具/散热；股性27.6[高弹性]", def:true},
      {name:"力量钻石", code:"301071", seg:"培育钻石", note:"培育钻石+工业金刚石+功能性金刚石散热；股性26.7[高弹性]", def:true},
      {name:"国机精工", code:"002046", seg:"超硬材料/金刚石", note:"超硬材料+轴承，央企；股性13.3", def:true},
      {name:"楚江新材", code:"002171", seg:"金刚石散热", note:"碳材料/铜基材料+热管理", def:true},
      {name:"潮宏基", code:"002345", seg:"珠宝零售/下游", note:"珠宝零售+培育钻石品牌布局[下游弹性]", def:true},
      {name:"曼卡龙", code:"300945", seg:"珠宝零售/下游", note:"珠宝零售，培育钻石产品线[小盘弹性]", def:true},
      // —— 备选池 ——
      {name:"中兵红箭", code:"000519", seg:"超硬材料/金刚石", note:"中南钻石=超硬材料全球龙头+弹药；股性10.9", def:false},
      {name:"博深股份", code:"002282", seg:"超硬材料/金刚石", note:"金刚石工具+高铁刹车片", def:false},
      {name:"飞荣达", code:"300602", seg:"金刚石散热", note:"电磁屏蔽/散热材料，AI服务器配套", def:false},
      {name:"岱勒新材", code:"300700", seg:"超硬材料/金刚石", note:"金刚线(光伏/蓝宝石切割)", def:false},
      {name:"三超新材", code:"300554", seg:"超硬材料/金刚石", note:"金刚线+金刚石工具", def:false},
      {name:"ST东尼", code:"603595", seg:"超硬材料/金刚石", note:"金刚线+碳化硅衬底", def:false},
      {name:"老凤祥", code:"600612", seg:"珠宝零售/下游", note:"黄金珠宝龙头(稳健)", def:false},
      {name:"迪阿股份", code:"301177", seg:"珠宝零售/下游", note:"钻戒品牌(DR)，培育钻石转型", def:false},
      {name:"莱绅通灵", code:"603900", seg:"珠宝零售/下游", note:"珠宝零售，钻石镶嵌", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"深中华A", code:"000017", seg:"珠宝零售/下游", note:"原「一年涨停≥10次」池 · 行业 饰品 · 近一年涨停 14 次（末日 2026-08-28）· 流通 32.0 亿", def:false, board:"main"},
      {name:"ST新华锦", code:"600735", seg:"珠宝零售/下游", note:"原「一年涨停≥10次」池 · 行业 饰品 · 近一年涨停 36 次（末日 2026-09-10）· 流通 27.3 亿 · **⚠ ST**", def:false, board:"main"}
    ,
      {name:"飞亚达", code:"000026", seg:"珠宝零售/下游", note:"涨停 · 封单0.49亿 · 成交2.87亿 · +10.03% · 东财行业 饰品（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 网络安全（2026-09 新增：概念大爆发、龙头连板；原池仅零散分布在软件链） ============
  security: {
    label: "🛡️ 网络安全",
    segOrder: ["安全产品/服务", "安全芯片/信创安全", "数据安全/认证"],
    stocks: [
      // —— 默认自选（弹性优先） ——
      {name:"深信服", code:"300454", seg:"安全产品/服务", note:"AI 安全+Agent，网络安全 AI 化核心[弹性]", def:true},
      {name:"启明星辰", code:"002439", seg:"安全产品/服务", note:"中国移动入主，安全运营龙头[弹性]", def:true},
      {name:"绿盟科技", code:"300369", seg:"安全产品/服务", note:"攻防/漏洞研究小盘[弹性]", def:true},
      {name:"天融信", code:"002212", seg:"安全产品/服务", note:"防火墙龙头，估值低[弹性]", def:true},
      {name:"电科网安", code:"002268", seg:"安全芯片/信创安全", note:"电科系密码/安全芯片（原卫士通）", def:true},
      {name:"迪普科技", code:"300768", seg:"安全产品/服务", note:"应用交付+安全，小盘[弹性]", def:true},
      {name:"任子行", code:"300311", seg:"安全产品/服务", note:"网络安全+舆情，小盘[弹性]", def:true},
      {name:"ST信源", code:"300352", seg:"安全产品/服务", note:"终端安全管理，小盘[弹性]", def:true},
      {name:"中新赛克", code:"002912", seg:"数据安全/认证", note:"网络可视化/数据安全[弹性]", def:true},
      {name:"格尔软件", code:"603232", seg:"数据安全/认证", note:"PKI/数字证书小盘[弹性]", def:true},
      {name:"中孚信息", code:"300659", seg:"数据安全/认证", note:"涉密数据安全，小盘[弹性]", def:true},
      {name:"吉大正元", code:"003029", seg:"数据安全/认证", note:"电子认证/密码，小盘[弹性]", def:true},
      {name:"三六零", code:"601360", seg:"安全产品/服务", note:"安全+AI 大模型（纳米搜索）", def:true},
      // —— 备选池（含科创板龙头，是否显示由看板里「按用户隔离」的科创板开关决定） ——
      {name:"奇安信", code:"688561", seg:"安全产品/服务", note:"政企安全龙头(科创板)", def:false},
      {name:"安恒信息", code:"688023", seg:"安全产品/服务", note:"数据安全/态势感知(科创板)", def:false},
      {name:"山石网科", code:"688030", seg:"安全产品/服务", note:"边界安全(科创板)", def:false},
      {name:"信安世纪", code:"688201", seg:"数据安全/认证", note:"金融密码/认证(科创板)", def:false},
      {name:"亚信安全", code:"688225", seg:"安全产品/服务", note:"云网安全(科创板)", def:false},
      {name:"三未信安", code:"688489", seg:"数据安全/认证", note:"密码芯片/板卡(科创板)", def:false},
      {name:"国投智能", code:"300188", seg:"数据安全/认证", note:"电子数据取证+大数据（原美亚柏科）", def:false},
      {name:"数字认证", code:"300579", seg:"数据安全/认证", note:"电子认证服务", def:false},
      // —— 2026-10-03 新增：池外近期强势股（20 日涨幅≥35%·流通≥30亿，已剔 ST/退/残留代码） ——
      {name:"永信至诚", code:"688244", seg:"安全产品/服务", note:"网络靶场/人才实训，政企安全（科创板）", def:false}
    ]
  },
  // ============ 可控核聚变（2026-09 新增：人造太阳+招标放量，2026 年大题材，原池完全空白） ============
  fusion: {
    label: "⚛️ 可控核聚变",
    segOrder: ["超导材料/磁体", "核心部件/真空室", "电源/控制系统", "工程/低温"],
    stocks: [
      // —— 默认自选（弹性优先） ——
      {name:"ST联光", code:"600363", seg:"超导材料/磁体", note:"高温超导磁体龙头，聚变装置核心[弹性]（原「联创光电」，2026-09-30 起因控股股东资金占用被实施其他风险警示 ⇒ 简称变更为 ST联光）", def:true},
      {name:"永鼎股份", code:"600105", seg:"超导材料/磁体", note:"超导带材+光缆，已有实际订单[弹性]", def:true},
      {name:"精达股份", code:"600577", seg:"超导材料/磁体", note:"特种导体/超导线材[弹性]", def:true},
      {name:"宝胜股份", code:"600973", seg:"超导材料/磁体", note:"超导电缆/特种线缆[弹性]", def:true},
      {name:"金杯电工", code:"002533", seg:"超导材料/磁体", note:"超导线+电磁线[弹性]", def:true},
      {name:"安泰科技", code:"000969", seg:"核心部件/真空室", note:"钨钼材料/第一壁（钨基面向等离子体材料）", def:true},
      {name:"合锻智能", code:"603011", seg:"核心部件/真空室", note:"聚变装置部件/成形设备[弹性]", def:true},
      {name:"海陆重工", code:"002255", seg:"核心部件/真空室", note:"核聚变装置/核电设备[小盘弹性]", def:true},
      {name:"东方钽业", code:"000962", seg:"核心部件/真空室", note:"钽铌材料（超导/真空部件）[弹性]", def:true},
      {name:"弘讯科技", code:"603015", seg:"电源/控制系统", note:"聚变电源/控制系统[小盘弹性]", def:true},
      {name:"雪人集团", code:"002639", seg:"工程/低温", note:"氦压缩机/低温设备（聚变冷却）[弹性]", def:true},
      {name:"中泰股份", code:"300435", seg:"工程/低温", note:"深冷设备/氦制冷[弹性]", def:true},
      {name:"国机重装", code:"601399", seg:"核心部件/真空室", note:"重型装备央企，聚变装置制造", def:true},
      {name:"久立特材", code:"002318", seg:"核心部件/真空室", note:"特种管材（聚变/核电用）", def:true},
      // —— 备选池 ——
      {name:"西部超导", code:"688122", seg:"超导材料/磁体", note:"超导线材龙头(科创板)", def:false},
      {name:"国光电气", code:"688776", seg:"核心部件/真空室", note:"真空室/微波器件(科创板)", def:false},
      {name:"皖能电力", code:"000543", seg:"工程/低温", note:"参股聚变新能，安徽国资", def:false},
      {name:"兰石重装", code:"603169", seg:"核心部件/真空室", note:"核电/聚变装备", def:false},
      {name:"中核科技", code:"000777", seg:"核心部件/真空室", note:"核级阀门", def:false},
      {name:"融发核电", code:"002366", seg:"核心部件/真空室", note:"核电设备", def:false},
      {name:"起帆电缆", code:"605222", seg:"超导材料/磁体", note:"特种电缆", def:false}
    ]
  },
  // ============ 农业/养殖/种业（2026-09 新增：猪周期+种业振兴，防御与周期兼备） ============
  agri: {
    label: "🐷 农业/养殖/种业",
    segOrder: ["生猪养殖", "种业", "饲料/动保", "种植/农产品"],
    stocks: [
      // —— 默认自选（弹性优先） ——
      {name:"巨星农牧", code:"603477", seg:"生猪养殖", note:"小盘猪企，成本改善[弹性]", def:true},
      {name:"神农集团", code:"605296", seg:"生猪养殖", note:"云南小盘猪企，成本领先[弹性]", def:true},
      {name:"华统股份", code:"002840", seg:"生猪养殖", note:"浙江猪企一体化[弹性]", def:true},
      {name:"牧原股份", code:"002714", seg:"生猪养殖", note:"生猪养殖龙头，成本最优", def:true},
      {name:"温氏股份", code:"300498", seg:"生猪养殖", note:"猪禽双主业龙头", def:true},
      {name:"唐人神", code:"002567", seg:"生猪养殖", note:"猪+饲料一体化[弹性]", def:true},
      {name:"隆平高科", code:"000998", seg:"种业", note:"种业龙头（转基因玉米）", def:true},
      {name:"登海种业", code:"002041", seg:"种业", note:"玉米种业龙头，转基因品种", def:true},
      {name:"大北农", code:"002385", seg:"种业", note:"转基因性状龙头+饲料", def:true},
      {name:"ST荃银", code:"300087", seg:"种业", note:"水稻种业，中化系[弹性]", def:true},
      {name:"海大集团", code:"002311", seg:"饲料/动保", note:"饲料龙头，水产料领先", def:true},
      {name:"生物股份", code:"600201", seg:"饲料/动保", note:"动物疫苗龙头", def:true},
      {name:"中牧股份", code:"600195", seg:"饲料/动保", note:"动保央企（疫苗/兽药）", def:true},
      {name:"中宠股份", code:"002891", seg:"种植/农产品", note:"宠物食品，海外+国内双增", def:true},
      {name:"北大荒", code:"600598", seg:"种植/农产品", note:"耕地资源龙头（土地价值）", def:true},
      // —— 备选池 ——
      {name:"新希望", code:"000876", seg:"生猪养殖", note:"猪+饲料大型企业", def:false},
      {name:"天康生物", code:"002100", seg:"生猪养殖", note:"猪+疫苗+饲料", def:false},
      {name:"国投丰乐", code:"000713", seg:"种业", note:"种子+农化", def:false},
      {name:"普莱柯", code:"603566", seg:"饲料/动保", note:"动物疫苗/兽药[弹性]", def:false},
      {name:"瑞普生物", code:"300119", seg:"饲料/动保", note:"宠物+畜禽动保", def:false},
      {name:"中粮糖业", code:"600737", seg:"种植/农产品", note:"白糖龙头（糖价周期）", def:false},
      {name:"海南橡胶", code:"601118", seg:"种植/农产品", note:"天然橡胶龙头", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"京基智农", code:"000048", seg:"生猪养殖", note:"原「一年涨停≥10次」池 · 行业 养殖业 · 近一年涨停 18 次（末日 2026-09-10）· 流通 96.4 亿", def:false, board:"main"},
      {name:"平潭发展", code:"000592", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 林业Ⅱ · 近一年涨停 27 次（末日 2026-09-24）· 流通 148.8 亿", def:false, board:"main"},
      {name:"中水渔业", code:"000798", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 渔业 · 近一年涨停 14 次（末日 2026-09-09）· 流通 37.4 亿", def:false, board:"main"},
      {name:"福建金森", code:"002679", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 林业Ⅱ · 近一年涨停 12 次（末日 2026-09-24）· 流通 28.1 亿", def:false, board:"main"},
      {name:"百洋股份", code:"002696", seg:"饲料/动保", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 饲料 · 2连板 · 封单 0.43亿 · 成交 1.04亿 · +9.97%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"亚盛集团", code:"600108", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 种植业 · 近一年涨停 15 次（末日 2026-09-08）· 流通 79.0 亿", def:false, board:"main"},
      {name:"金健米业", code:"600127", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 农产品加工 · 近一年涨停 14 次（末日 2026-10-09）· 流通 93.4 亿", def:false, board:"main"},
      {name:"*ST景谷", code:"600265", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 林业Ⅱ · 近一年涨停 18 次（末日 2026-07-03）· 流通 28.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"新赛股份", code:"600540", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 种植业 · 近一年涨停 11 次（末日 2026-09-09）· 流通 31.1 亿", def:false, board:"main"},
      {name:"国投中鲁", code:"600962", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 农产品加工 · 近一年涨停 10 次（末日 2026-08-03）· 流通 63.0 亿", def:false, board:"main"},
      {name:"宏辉果蔬", code:"603336", seg:"种植/农产品", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 种植业 · 涨停 · 封单 0.28亿 · 成交 3.26亿 · +10.00%（2026-10-12）", def:false, board:"main"},
      {name:"安德利", code:"605198", seg:"种植/农产品", note:"原「一年涨停≥10次」池 · 行业 农产品加工 · 近一年涨停 10 次（末日 2026-09-29）· 流通 165.6 亿", def:false, board:"main"}
    ,
      {name:"东方海洋", code:"002086", seg:"种植/农产品", note:"龙虎榜净买0.98亿（买6.22亿/卖5.24亿） · 当日+9.97% · 炸板 · 成交31.80亿 · +10.08% · 炸板6次 · 东财行业 农产品加工（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"邦基科技", code:"603151", seg:"饲料/动保", note:"炸板 · 成交2.76亿 · +5.54% · 炸板4次 · 东财行业 饲料（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"天邦食品", code:"002124", seg:"生猪养殖", note:"涨停 · 封单0.45亿 · 成交3.55亿 · +10.00% · 东财行业 养殖业（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 基建/建筑/建材（2026-09 新增：政策刺激敏感，机构建议关注基建链条） ============
  infra: {
    label: "🏗️ 基建/建筑/建材",
    segOrder: ["建筑央国企/工程", "建材/水泥", "工程机械", "装饰/钢结构"],
    stocks: [
      // —— 默认自选（弹性优先） ——
      {name:"四川路桥", code:"600039", seg:"建筑央国企/工程", note:"四川基建+矿产，业绩弹性[弹性]", def:true},
      {name:"安徽建工", code:"600502", seg:"建筑央国企/工程", note:"区域基建+地产，低估值[弹性]", def:true},
      {name:"山东路桥", code:"000498", seg:"建筑央国企/工程", note:"山东基建，订单饱满[弹性]", def:true},
      {name:"隧道股份", code:"600820", seg:"建筑央国企/工程", note:"上海隧道工程+数字基建", def:true},
      {name:"中国电建", code:"601669", seg:"建筑央国企/工程", note:"电力工程央企（水电/新能源）", def:true},
      {name:"中国能建", code:"601868", seg:"建筑央国企/工程", note:"能源建设央企+氢能", def:true},
      {name:"东方雨虹", code:"002271", seg:"建材/水泥", note:"防水龙头，地产链弹性[弹性]", def:true},
      {name:"三棵树", code:"603737", seg:"建材/水泥", note:"涂料龙头，地产链弹性[弹性]", def:true},
      {name:"中国巨石", code:"600176", seg:"建材/水泥", note:"玻纤全球龙头（周期+风电）", def:true},
      {name:"中材科技", code:"002080", seg:"建材/水泥", note:"玻纤+风电叶片+锂电隔膜", def:true},
      {name:"北新建材", code:"000786", seg:"建材/水泥", note:"石膏板龙头，央企", def:true},
      {name:"三一重工", code:"600031", seg:"工程机械", note:"工程机械龙头（挖机周期+出海）", def:true},
      {name:"徐工机械", code:"000425", seg:"工程机械", note:"工程机械+矿山设备", def:true},
      {name:"柳工", code:"000528", seg:"工程机械", note:"装载机龙头，小盘弹性[弹性]", def:true},
      {name:"鸿路钢构", code:"002541", seg:"装饰/钢结构", note:"钢结构加工龙头[弹性]", def:true},
      {name:"精工钢构", code:"600496", seg:"装饰/钢结构", note:"钢结构+装配式建筑", def:true},
      // —— 备选池 ——
      {name:"中国建筑", code:"601668", seg:"建筑央国企/工程", note:"房建央企龙头，PE 极低", def:false},
      {name:"中国中铁", code:"601390", seg:"建筑央国企/工程", note:"铁路基建央企", def:false},
      {name:"中国交建", code:"601800", seg:"建筑央国企/工程", note:"公路/港口基建央企", def:false},
      {name:"海螺水泥", code:"600585", seg:"建材/水泥", note:"水泥龙头（供给侧）", def:false},
      {name:"华新建材", code:"600801", seg:"建材/水泥", note:"水泥+骨料，出海", def:false},
      {name:"金螳螂", code:"002081", seg:"装饰/钢结构", note:"公装龙头", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"福建水泥", code:"600802", seg:"建材/水泥", note:"福建水泥（建材/水泥）", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"深物业A", code:"000011", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 10 次（末日 2026-09-30）· 流通 61.8 亿", def:false, board:"main"},
      {name:"华联控股", code:"000036", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 12 次（末日 2026-09-29）· 流通 55.4 亿", def:false, board:"main"},
      {name:"*ST皇庭", code:"000056", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 房地产服务 · 近一年涨停 24 次（末日 2026-09-22）· 流通 19.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"我爱我家", code:"000560", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 房地产服务 · 近一年涨停 13 次（末日 2026-09-23）· 流通 77.5 亿", def:false, board:"main"},
      {name:"*ST中迪", code:"000609", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 62 次（末日 2026-08-04）· 流通 24.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"盈新发展", code:"000620", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 31 次（末日 2026-09-08）· 流通 137.3 亿", def:false, board:"main"},
      {name:"*ST发展", code:"000838", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 23 次（末日 2026-09-30）· 流通 24.3 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST数源", code:"000909", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 18 次（末日 2026-09-09）· 流通 24.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"中工国际", code:"002051", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 12 次（末日 2026-07-27）· 流通 105.7 亿", def:false, board:"main"},
      {name:"海南发展", code:"002163", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 11 次（末日 2026-01-19）· 流通 60.3 亿", def:false, board:"main"},
      {name:"九鼎新材", code:"002201", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 玻璃玻纤 · 近一年涨停 16 次（末日 2026-09-11）· 流通 52.1 亿", def:false, board:"main"},
      {name:"合肥城建", code:"002208", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 25 次（末日 2026-07-24）· 流通 74.5 亿", def:false, board:"main"},
      {name:"世联行", code:"002285", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 房地产服务 · 近一年涨停 12 次（末日 2026-09-21）· 流通 58.0 亿", def:false, board:"main"},
      {name:"*ST南置", code:"002305", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 17 次（末日 2026-07-03）· 流通 34.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST雅博", code:"002323", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 21 次（末日 2026-06-29）· 流通 25.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST棕榈", code:"002431", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 基础建设 · 近一年涨停 13 次（末日 2026-07-16）· 流通 22.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST瑞和", code:"002620", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 34 次（末日 2026-08-24）· 流通 15.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"友邦吊顶", code:"002718", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 装修建材 · 近一年涨停 18 次（末日 2026-07-14）· 流通 78.8 亿", def:false, board:"main"},
      {name:"*ST建艺", code:"002789", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 33 次（末日 2026-09-01）· 流通 23.2 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"ST中装", code:"002822", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 房地产服务 · 近一年涨停 20 次（末日 2026-07-03）· 流通 30.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"名雕股份", code:"002830", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 16 次（末日 2026-08-31）· 流通 14.1 亿", def:false, board:"main"},
      {name:"*ST美芝", code:"002856", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 34 次（末日 2026-09-30）· 流通 22.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"豪尔赛", code:"002963", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 14 次（末日 2026-09-21）· 流通 28.8 亿", def:false, board:"main"},
      {name:"中天精装", code:"002989", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 14 次（末日 2026-09-23）· 流通 40.1 亿", def:false, board:"main"},
      {name:"中岩大地", code:"003001", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 11 次（末日 2026-09-17）· 流通 20.8 亿", def:false, board:"main"},
      {name:"ST海泰", code:"600082", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 11 次（末日 2026-07-03）· 流通 21.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"香江控股", code:"600162", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 21 次（末日 2026-09-08）· 流通 128.8 亿", def:false, board:"main"},
      {name:"科新发展", code:"600234", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 18 次（末日 2026-09-03）· 流通 48.8 亿", def:false, board:"main"},
      {name:"万通发展", code:"600246", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 13 次（末日 2026-08-31）· 流通 224.6 亿", def:false, board:"main"},
      {name:"*ST华幸", code:"600340", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 12 次（末日 2026-09-28）· 流通 49.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"首开股份", code:"600376", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 15 次（末日 2026-08-12）· 流通 79.5 亿", def:false, board:"main"},
      {name:"ST龙元", code:"600491", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房屋建设Ⅱ · 近一年涨停 16 次（末日 2026-09-10）· 流通 21.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"华建集团", code:"600629", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 工程咨询服务Ⅱ · 近一年涨停 18 次（末日 2026-10-09）· 流通 203.9 亿", def:false, board:"main"},
      {name:"ST金顶", code:"600678", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 水泥 · 近一年涨停 14 次（末日 2026-06-25）· 流通 18.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"京投发展", code:"600683", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 房地产开发 · 近一年涨停 27 次（末日 2026-08-27）· 流通 63.0 亿", def:false, board:"main"},
      {name:"华远控股", code:"600743", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 房地产服务 · 近一年涨停 10 次（末日 2026-09-23）· 流通 54.0 亿", def:false, board:"main"},
      {name:"厦工股份", code:"600815", seg:"工程机械", note:"原「一年涨停≥10次」池 · 行业 工程机械 · 近一年涨停 21 次（末日 2026-09-24）· 流通 64.2 亿", def:false, board:"main"},
      {name:"柏诚股份", code:"601133", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 17 次（末日 2026-09-18）· 流通 108.5 亿", def:false, board:"main"},
      {name:"中国核建", code:"601611", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 基础建设 · 近一年涨停 11 次（末日 2026-08-03）· 流通 302.3 亿", def:false, board:"main"},
      {name:"中衡设计", code:"603017", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 工程咨询服务Ⅱ · 近一年涨停 13 次（末日 2026-04-29）· 流通 27.4 亿", def:false, board:"main"},
      {name:"恒尚节能", code:"603137", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 16 次（末日 2026-10-08）· 流通 33.0 亿", def:false, board:"main"},
      {name:"圣晖集成", code:"603163", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 25 次（末日 2026-09-08）· 流通 71.4 亿", def:false, board:"main"},
      {name:"宏和科技", code:"603256", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 玻璃玻纤 · 近一年涨停 25 次（末日 2026-08-05）· 流通 1007.9 亿", def:false, board:"main"},
      {name:"*ST东珠", code:"603359", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 基础建设 · 近一年涨停 10 次（末日 2026-08-26）· 流通 8.6 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST亚士", code:"603378", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 装修建材 · 近一年涨停 20 次（末日 2026-09-10）· 流通 18.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"祥和实业", code:"603500", seg:"工程机械", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 轨交设备Ⅱ · 涨停 · 封单 0.17亿 · 成交 4.69亿 · +9.96%（2026-10-12）", def:false, board:"main"},
      {name:"再升科技", code:"603601", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 22 次（末日 2026-09-10）· 流通 100.6 亿", def:false, board:"main"},
      {name:"韩建河山", code:"603616", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 水泥 · 近一年涨停 13 次（末日 2026-06-18）· 流通 21.9 亿", def:false, board:"main"},
      {name:"*ST利达", code:"603828", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 29 次（末日 2026-08-20）· 流通 34.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST正平", code:"603843", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 基础建设 · 近一年涨停 64 次（末日 2026-07-23）· 流通 39.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"亚翔集成", code:"603929", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 26 次（末日 2026-08-17）· 流通 286.4 亿", def:false, board:"main"},
      {name:"ST百利", code:"603959", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 15 次（末日 2026-08-21）· 流通 20.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"山东玻纤", code:"605006", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 玻璃玻纤 · 近一年涨停 18 次（末日 2026-09-02）· 流通 88.8 亿", def:false, board:"main"},
      {name:"时空科技", code:"605178", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 19 次（末日 2026-09-22）· 流通 60.9 亿", def:false, board:"main"},
      {name:"德才股份", code:"605287", seg:"装饰/钢结构", note:"原「一年涨停≥10次」池 · 行业 装修装饰Ⅱ · 近一年涨停 21 次（末日 2026-10-12）· 流通 64.1 亿", def:false, board:"main"},
      {name:"罗曼股份", code:"605289", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 18 次（末日 2026-08-12）· 流通 129.2 亿", def:false, board:"main"},
      {name:"园林股份", code:"605303", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 基础建设 · 近一年涨停 19 次（末日 2026-10-08）· 流通 44.7 亿", def:false, board:"main"},
      {name:"法狮龙", code:"605318", seg:"建材/水泥", note:"原「一年涨停≥10次」池 · 行业 装修建材 · 近一年涨停 17 次（末日 2026-07-31）· 流通 88.9 亿", def:false, board:"main"},
      {name:"上海港湾", code:"605598", seg:"建筑央国企/工程", note:"原「一年涨停≥10次」池 · 行业 专业工程 · 近一年涨停 15 次（末日 2026-07-10）· 流通 56.2 亿", def:false, board:"main"}
    ,
      {name:"深深房Ａ", code:"000029", seg:"建筑央国企/工程", note:"涨停 · 封单0.42亿 · 成交1.33亿 · +9.99% · 东财行业 房地产开发（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"鲁阳节能", code:"002088", seg:"建材/水泥", note:"龙虎榜净买-0.23亿（买0.76亿/卖0.99亿） · 当日+10.02% · 东财行业 装修建材（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"东南网架", code:"002135", seg:"建筑央国企/工程", note:"涨停 · 封单0.33亿 · 成交0.63亿 · +10.02% · 东财行业 专业工程（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"北新路桥", code:"002307", seg:"建筑央国企/工程", note:"涨停 · 封单1.09亿 · 成交3.77亿 · +9.91% · 东财行业 基础建设（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"海南瑞泽", code:"002596", seg:"建材/水泥", note:"涨停 · 封单0.15亿 · 成交2.41亿 · +10.13% · 东财行业 水泥（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"扬子新材", code:"002652", seg:"建材/水泥", note:"龙虎榜净买0.20亿（买0.47亿/卖0.27亿） · 当日-3.17% · 东财行业 装修建材（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"华阳国际", code:"002949", seg:"建筑央国企/工程", note:"炸板 · 成交3.71亿 · +5.81% · 炸板1次 · 东财行业 工程咨询服务Ⅱ（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"森特股份", code:"603098", seg:"建筑央国企/工程", note:"涨停 · 封单0.29亿 · 成交0.46亿 · +10.01% · 东财行业 专业工程（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"奥雅股份", code:"300949", seg:"建筑央国企/工程", note:"龙虎榜净买-0.31亿（买2.90亿/卖3.20亿） · 当日+12.52% · 东财行业 基础建设（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"公元股份", code:"002641", seg:"建材/水泥", note:"炸板 · 成交2.09亿 · +8.31% · 炸板1次 · 东财行业 装修建材（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"拓山重工", code:"001226", seg:"工程机械", note:"涨停 · 封单0.19亿 · 成交0.67亿 · +10.01% · 东财行业 工程机械（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"郑中设计", code:"002811", seg:"装饰/钢结构", note:"涨停 · 封单0.73亿 · 成交1.18亿 · +9.98% · 东财行业 装修装饰Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"晶雪节能", code:"301010", seg:"建材/水泥", note:"涨停 · 封单0.32亿 · 成交5.47亿 · +20.01% · 东财行业 装修建材（自动补链 2026-11-09）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"},
      {name:"三峡新材", code:"600293", seg:"建材/水泥", note:"炸板 · 成交7.16亿 · +4.08% · 炸板1次 · 东财行业 玻璃玻纤（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"龙建股份", code:"600853", seg:"建筑央国企/工程", note:"涨停 · 封单0.02亿 · 成交2.88亿 · +10.00% · 东财行业 基础建设（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 公用事业（2026-09 新增：红利防御主线，机构建议关注） ============
  utility: {
    label: "💧 公用事业",
    segOrder: ["水电/清洁能源", "水务", "燃气", "环保"],
    stocks: [
      // —— 默认自选 ——
      {name:"川投能源", code:"600674", seg:"水电/清洁能源", note:"雅砻江水电参股，现金流稳", def:true},
      {name:"华能水电", code:"600025", seg:"水电/清洁能源", note:"澜沧江水电，装机成长", def:true},
      {name:"桂冠电力", code:"600236", seg:"水电/清洁能源", note:"红水河流域水电，高股息", def:true},
      {name:"黔源电力", code:"002039", seg:"水电/清洁能源", note:"贵州水电，小盘红利[弹性]", def:true},
      {name:"洪城环境", code:"600461", seg:"水务", note:"南昌水务+燃气，高股息", def:true},
      {name:"兴蓉环境", code:"000598", seg:"水务", note:"成都水务龙头，稳健分红", def:true},
      {name:"重庆水务", code:"601158", seg:"水务", note:"重庆水务垄断，高股息", def:true},
      {name:"新奥股份", code:"600803", seg:"燃气", note:"天然气全产业链+直销气", def:true},
      {name:"深圳燃气", code:"601139", seg:"燃气", note:"深圳城燃+光伏胶膜", def:true},
      {name:"九丰能源", code:"605090", seg:"燃气", note:"LPG/LNG 贸易+能源服务[弹性]", def:true},
      {name:"瀚蓝环境", code:"600323", seg:"环保", note:"固废+燃气+水务综合环境", def:true},
      {name:"伟明环保", code:"603568", seg:"环保", note:"垃圾焚烧龙头+高冰镍", def:true},
      {name:"高能环境", code:"603588", seg:"环保", note:"危废资源化+运营[弹性]", def:true},
      {name:"侨银股份", code:"002973", seg:"环保", note:"环卫服务小盘[弹性]", def:true},
      // —— 备选池 ——
      {name:"长江电力", code:"600900", seg:"水电/清洁能源", note:"水电之王，现金奶牛", def:false},
      {name:"国投电力", code:"600886", seg:"水电/清洁能源", note:"水电+火电", def:false},
      {name:"首创环保", code:"600008", seg:"水务", note:"水务+固废", def:false},
      {name:"佛燃能源", code:"002911", seg:"燃气", note:"佛山城燃", def:false},
      {name:"盈峰环境", code:"000967", seg:"环保", note:"环卫装备+服务", def:false},
      {name:"玉禾田", code:"300815", seg:"环保", note:"环卫服务", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"金圆股份", code:"000546", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 11 次（末日 2026-10-09）· 流通 31.3 亿", def:false, board:"main"},
      {name:"德龙汇能", code:"000593", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 28 次（末日 2026-08-13）· 流通 68.7 亿", def:false, board:"main"},
      {name:"ST金鸿", code:"000669", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 29 次（末日 2026-08-12）· 流通 26.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"*ST启环", code:"000826", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 17 次（末日 2026-07-31）· 流通 24.7 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"法尔胜", code:"000890", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环保设备Ⅱ · 近一年涨停 26 次（末日 2026-09-08）· 流通 29.0 亿", def:false, board:"main"},
      {name:"美能能源", code:"001299", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 11 次（末日 2026-09-10）· 流通 28.0 亿", def:false, board:"main"},
      {name:"胜通能源", code:"001331", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 23 次（末日 2026-08-04）· 流通 99.5 亿", def:false, board:"main"},
      {name:"楚环科技", code:"001336", seg:"环保", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 环保设备Ⅱ · 机构2席 · 净买 -0.63亿（买 0.07亿 / 卖 0.70亿）· 当日 -9.99%（2026-10-12）", def:false, board:"main"},
      {name:"华宏科技", code:"002645", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环保设备Ⅱ · 近一年涨停 12 次（末日 2026-08-14）· 流通 108.6 亿", def:false, board:"main"},
      {name:"*ST国中", code:"600187", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 13 次（末日 2026-07-16）· 流通 19.9 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"国新能源", code:"600617", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 12 次（末日 2026-10-08）· 流通 65.2 亿", def:false, board:"main"},
      {name:"大众公用", code:"600635", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 10 次（末日 2026-05-26）· 流通 106.9 亿", def:false, board:"main"},
      {name:"祥龙电业", code:"600769", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 13 次（末日 2026-09-08）· 流通 50.8 亿", def:false, board:"main"},
      {name:"水发燃气", code:"603318", seg:"燃气", note:"原「一年涨停≥10次」池 · 行业 燃气Ⅱ · 近一年涨停 19 次（末日 2026-09-10）· 流通 39.4 亿", def:false, board:"main"},
      {name:"中持股份", code:"603903", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 10 次（末日 2026-09-22）· 流通 32.8 亿", def:false, board:"main"},
      {name:"正和生态", code:"605069", seg:"环保", note:"原「一年涨停≥10次」池 · 行业 环境治理 · 近一年涨停 12 次（末日 2026-09-14）· 流通 26.0 亿", def:false, board:"main"}
    ,
      {name:"劲旅环境", code:"001230", seg:"环保", note:"龙虎榜净买-0.46亿（买0.50亿/卖0.96亿） · 当日-0.83% · 东财行业 环境治理（自动补链 2026-11-06 龙虎榜2026-11-05）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"大地海洋", code:"301068", seg:"环保", note:"炸板 · 成交2.64亿 · +10.79% · 炸板1次 · 东财行业 环境治理（自动补链 2026-11-09 炸板池）", def:false, board:"gem", auto:"chainfill", added:"2026-11-09"},
      {name:"东方环宇", code:"603706", seg:"燃气", note:"涨停 · 封单0.02亿 · 成交1.95亿 · +10.03% · 东财行业 燃气Ⅱ（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"联泰环保", code:"603797", seg:"环保", note:"炸板 · 成交2.04亿 · +2.96% · 炸板1次 · 东财行业 环境治理（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 化工/新材料（2026-09 新增：周期走强 + 新材料与半导体/新能源交叉） ============
  chem: {
    label: "🧪 化工/新材料",
    segOrder: ["化工龙头", "农化/化肥", "新材料", "化纤/其他"],
    stocks: [
      // —— 默认自选 ——
      {name:"万华化学", code:"600309", seg:"化工龙头", note:"MDI 全球龙头，化工茅", def:true},
      {name:"华鲁恒升", code:"600426", seg:"化工龙头", note:"煤化工龙头，成本领先", def:true},
      {name:"扬农化工", code:"600486", seg:"农化/化肥", note:"农药龙头（麦草畏/菊酯），先正达系", def:true},
      {name:"新洋丰", code:"000902", seg:"农化/化肥", note:"磷复肥龙头，磷矿一体化[弹性]", def:true},
      {name:"云天化", code:"600096", seg:"农化/化肥", note:"磷肥+磷矿，业绩弹性大[弹性]", def:true},
      {name:"兴发集团", code:"600141", seg:"农化/化肥", note:"磷化工+电子化学品（半导体材料）", def:true},
      {name:"川恒股份", code:"002895", seg:"农化/化肥", note:"磷矿+磷酸铁（新能源）[弹性]", def:true},
      {name:"龙佰集团", code:"002601", seg:"新材料", note:"钛白粉全球龙头+海绵钛", def:true},
      {name:"合盛硅业", code:"603260", seg:"新材料", note:"工业硅+有机硅龙头", def:true},
      {name:"国瓷材料", code:"300285", seg:"新材料", note:"电子陶瓷/齿科/催化材料", def:true},
      {name:"蓝晓科技", code:"300487", seg:"新材料", note:"吸附分离树脂（盐湖提锂/生命科学）[弹性]", def:true},
      {name:"泰和新材", code:"002254", seg:"新材料", note:"芳纶龙头（防护/航空）", def:true},
      {name:"新和成", code:"002001", seg:"化工龙头", note:"维生素+香精+新材料（PPS）", def:true},
      {name:"浙江龙盛", code:"600352", seg:"化工龙头", note:"染料全球龙头", def:true},
      {name:"东岳硅材", code:"300821", seg:"新材料", note:"有机硅小盘[弹性]", def:true},
      {name:"金发科技", code:"600143", seg:"新材料", note:"改性塑料龙头+可降解", def:true},
      // —— 备选池 ——
      {name:"桐昆股份", code:"601233", seg:"化纤/其他", note:"涤纶长丝龙头", def:false},
      {name:"新凤鸣", code:"603225", seg:"化纤/其他", note:"涤纶长丝+差别化", def:false},
      {name:"恒逸石化", code:"000703", seg:"化纤/其他", note:"炼化+化纤一体化", def:false},
      {name:"普利特", code:"002324", seg:"新材料", note:"改性塑料+锂电材料", def:false},
      {name:"闰土股份", code:"002440", seg:"化工龙头", note:"染料（分散染料）", def:false},
      {name:"联化科技", code:"002250", seg:"农化/化肥", note:"农药中间体 CDMO", def:false},
      {name:"湖北宜化", code:"000422", seg:"农化/化肥", note:"化肥+化工，周期弹性", def:false},
      // —— 2026-10-03 新增：近期强势股（20 日涨幅≥35%，行情源逐只核代码/简称） ——
      {name:"善水科技", code:"301190", seg:"化纤/其他", note:"染料中间体/精细化工", def:false},
      {name:"新亚制程", code:"002388", seg:"新材料", note:"电子制程化学品/胶粘剂+电子元器件分销", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"ST晨鸣", code:"000488", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 造纸 · 近一年涨停 11 次（末日 2026-06-10）· 流通 34.5 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"新金路", code:"000510", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 23 次（末日 2026-08-05）· 流通 90.0 亿", def:false, board:"main"},
      {name:"金浦钛业", code:"000545", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 11 次（末日 2026-07-06）· 流通 21.6 亿", def:false, board:"main"},
      {name:"ST海龙", code:"000677", seg:"化纤/其他", note:"原「一年涨停≥10次」池 · 行业 化学纤维 · 近一年涨停 14 次（末日 2026-08-26）· 流通 14.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"国风新材", code:"000859", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 21 次（末日 2026-08-11）· 流通 77.3 亿", def:false, board:"main"},
      {name:"佛塑科技", code:"000973", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 12 次（末日 2026-08-10）· 流通 113.5 亿", def:false, board:"main"},
      {name:"农心科技", code:"001231", seg:"农化/化肥", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 农化制品 · 涨停 · 封单 2.02亿 · 成交 1.92亿 · +10.01%（2026-10-12）", def:false, board:"main"},
      {name:"博菲电气", code:"001255", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 11 次（末日 2026-01-16）· 流通 21.2 亿", def:false, board:"main"},
      {name:"黑猫股份", code:"002068", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 橡胶 · 近一年涨停 11 次（末日 2026-09-16）· 流通 64.8 亿", def:false, board:"main"},
      {name:"红 宝 丽", code:"002165", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 14 次（末日 2026-08-28）· 流通 49.3 亿", def:false, board:"main"},
      {name:"ST宏达", code:"002211", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 11 次（末日 2026-07-28）· 流通 15.8 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"安妮股份", code:"002235", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 造纸 · 近一年涨停 14 次（末日 2026-08-11）· 流通 43.0 亿", def:false, board:"main"},
      {name:"美盈森", code:"002303", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 10 次（末日 2026-09-29）· 流通 66.8 亿", def:false, board:"main"},
      {name:"神剑股份", code:"002361", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 26 次（末日 2026-08-04）· 流通 78.3 亿", def:false, board:"main"},
      {name:"中锐股份", code:"002374", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 11 次（末日 2026-07-24）· 流通 36.0 亿", def:false, board:"main"},
      {name:"百川股份", code:"002455", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 12 次（末日 2026-07-01）· 流通 44.3 亿", def:false, board:"main"},
      {name:"金正大", code:"002470", seg:"农化/化肥", note:"原「一年涨停≥10次」池 · 行业 农化制品 · 近一年涨停 14 次（末日 2026-09-09）· 流通 64.1 亿", def:false, board:"main"},
      {name:"顺灏股份", code:"002565", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 17 次（末日 2026-10-08）· 流通 94.9 亿", def:false, board:"main"},
      {name:"双星新材", code:"002585", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 20 次（末日 2026-09-21）· 流通 86.4 亿", def:false, board:"main"},
      {name:"恒大高新", code:"002591", seg:"化工龙头", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制品 · 涨停 · 封单 0.32亿 · 成交 2.60亿 · +9.98%（2026-10-12）", def:false, board:"main"},
      {name:"道明光学", code:"002632", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 11 次（末日 2026-09-02）· 流通 49.7 亿", def:false, board:"main"},
      {name:"华源控股", code:"002787", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 17 次（末日 2026-09-16）· 流通 57.5 亿", def:false, board:"main"},
      {name:"集泰股份", code:"002909", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 10 次（末日 2026-09-24）· 流通 25.8 亿", def:false, board:"main"},
      {name:"嘉美包装", code:"002969", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 26 次（末日 2026-09-03）· 流通 112.3 亿", def:false, board:"main"},
      {name:"金富科技", code:"003018", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 35 次（末日 2026-09-03）· 流通 117.3 亿", def:false, board:"main"},
      {name:"金丹科技", code:"300829", seg:"化工龙头", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制品 · 涨停 · 封单 1.31亿 · 成交 6.13亿 · +20.00%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"康欣新材", code:"600076", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 12 次（末日 2026-07-28）· 流通 29.3 亿", def:false, board:"main"},
      {name:"乐凯胶片", code:"600135", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 10 次（末日 2026-09-16）· 流通 41.8 亿", def:false, board:"main"},
      {name:"赤天化", code:"600227", seg:"农化/化肥", note:"原「一年涨停≥10次」池 · 行业 农化制品 · 近一年涨停 24 次（末日 2026-09-08）· 流通 47.8 亿", def:false, board:"main"},
      {name:"红星发展", code:"600367", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 16 次（末日 2026-08-24）· 流通 97.6 亿", def:false, board:"main"},
      {name:"*ST三房", code:"600370", seg:"化纤/其他", note:"原「一年涨停≥10次」池 · 行业 化学纤维 · 近一年涨停 25 次（末日 2026-10-13）· 流通 58.3 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"六国化工", code:"600470", seg:"农化/化肥", note:"原「一年涨停≥10次」池 · 行业 农化制品 · 近一年涨停 12 次（末日 2026-08-25）· 流通 28.3 亿", def:false, board:"main"},
      {name:"中化国际", code:"600500", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 11 次（末日 2026-09-16）· 流通 175.1 亿", def:false, board:"main"},
      {name:"潞化科技", code:"600691", seg:"农化/化肥", note:"原「一年涨停≥10次」池 · 行业 农化制品 · 近一年涨停 10 次（末日 2026-09-08）· 流通 63.9 亿", def:false, board:"main"},
      {name:"金瑞矿业", code:"600714", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 14 次（末日 2026-09-21）· 流通 48.3 亿", def:false, board:"main"},
      {name:"金牛化工", code:"600722", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 24 次（末日 2026-10-08）· 流通 100.3 亿", def:false, board:"main"},
      {name:"宜宾纸业", code:"600793", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 造纸 · 近一年涨停 10 次（末日 2026-09-16）· 流通 27.8 亿", def:false, board:"main"},
      {name:"东材科技", code:"601208", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 17 次（末日 2026-09-16）· 流通 465.7 亿", def:false, board:"main"},
      {name:"宿迁联盛", code:"603065", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 14 次（末日 2026-09-24）· 流通 61.8 亿", def:false, board:"main"},
      {name:"振华股份", code:"603067", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 21 次（末日 2026-10-09）· 流通 333.4 亿", def:false, board:"main"},
      {name:"新亚强", code:"603155", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 10 次（末日 2026-10-09）· 流通 74.1 亿", def:false, board:"main"},
      {name:"亚邦股份", code:"603188", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 10 次（末日 2026-10-13）· 流通 31.1 亿", def:false, board:"main"},
      {name:"键邦股份", code:"603285", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 10 次（末日 2026-09-14）· 流通 21.0 亿", def:false, board:"main"},
      {name:"天洋新材", code:"603330", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 13 次（末日 2026-08-24）· 流通 38.6 亿", def:false, board:"main"},
      {name:"长裕集团", code:"603407", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 11 次（末日 2026-07-29）· 流通 18.3 亿", def:false, board:"main"},
      {name:"*ST集友", code:"603429", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 16 次（末日 2026-08-21）· 流通 44.1 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"艾艾精工", code:"603580", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 19 次（末日 2026-09-22）· 流通 90.1 亿", def:false, board:"main"},
      {name:"大胜达", code:"603687", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 包装印刷 · 近一年涨停 16 次（末日 2026-08-25）· 流通 73.9 亿", def:false, board:"main"},
      {name:"ST嘉澳", code:"603822", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 21 次（末日 2026-07-03）· 流通 53.0 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"百合花", code:"603823", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 22 次（末日 2026-09-08）· 流通 166.5 亿", def:false, board:"main"},
      {name:"兴业股份", code:"603928", seg:"新材料", note:"原「一年涨停≥10次」池 · 行业 塑料 · 近一年涨停 12 次（末日 2026-10-08）· 流通 43.8 亿", def:false, board:"main"},
      {name:"三孚股份", code:"603938", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学原料 · 近一年涨停 27 次（末日 2026-09-11）· 流通 148.7 亿", def:false, board:"main"},
      {name:"醋化股份", code:"603968", seg:"化工龙头", note:"原「龙虎榜·涨停板（监控池）」池 · 行业 化学制品 · 涨停 · 封单 0.18亿 · 成交 3.21亿 · +10.03%（2026-10-12） · 同日亦上龙虎榜", def:false, board:"main"},
      {name:"宏柏新材", code:"605366", seg:"化工龙头", note:"原「一年涨停≥10次」池 · 行业 化学制品 · 近一年涨停 14 次（末日 2026-09-28）· 流通 72.5 亿", def:false, board:"main"}
    ,
      {name:"英力特", code:"000635", seg:"化工龙头", note:"龙虎榜净买0.51亿（买1.55亿/卖1.04亿） · 当日+8.82% · 东财行业 化学原料（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"联合化学", code:"301209", seg:"化工龙头", note:"涨停 · 封单0.59亿 · 成交3.44亿 · +20.01% · 东财行业 化学制品（自动补链 2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"},
      {name:"福莱新材", code:"605488", seg:"新材料", note:"炸板 · 成交20.73亿 · +6.50% · 炸板1次 · 东财行业 塑料（自动补链 2026-11-09 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"红太阳", code:"000525", seg:"农化/化肥", note:"2连板 · 封单0.05亿 · 成交11.90亿 · +9.96% · 龙虎榜净买0.99亿（买1.49亿/卖0.50亿） · 当日+10.09% · 东财行业 农化制品（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"高争民爆", code:"002827", seg:"化工龙头", note:"龙虎榜净买-1.47亿（买1.70亿/卖3.17亿） · 当日-10.00% · 东财行业 化学制品（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"格林生物", code:"301688", seg:"化工龙头", note:"龙虎榜净买0.00亿（买0.41亿/卖0.41亿） · 当日+7.11% · 东财行业 化学制品（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"东方碳素", code:"920175", seg:"新材料", note:"龙虎榜净买0.06亿（买0.26亿/卖0.20亿） · 当日+18.85% · 东财行业 非金属材料Ⅱ（自动补链 2026-11-09 龙虎榜2026-11-06）", def:false, board:"bj", auto:"chainfill", added:"2026-11-09"}
    ,
      {name:"丰倍生物", code:"603334", seg:"化工龙头", note:"炸板 · 成交1.11亿 · +4.47% · 炸板1次 · 东财行业 化学制品（自动补链 2026-11-06 炸板池）", def:false, board:"main", auto:"chainfill", added:"2026-11-06"}
    ,
      {name:"保利联合", code:"002037", seg:"化工龙头", note:"涨停 · 封单4.35亿 · 成交0.25亿 · +10.05% · 东财行业 化学制品（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"晶华新材", code:"603683", seg:"化工龙头", note:"涨停 · 封单0.03亿 · 成交6.68亿 · +10.01% · 东财行业 化学制品（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"上纬新材", code:"688585", seg:"新材料", note:"涨停 · 封单0.08亿 · 成交33.25亿 · +20.00% · 东财行业 塑料（自动补链 2026-11-09）", def:false, board:"star", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 物流/港口/航空（2026-09 新增：交运其他细分，红利+运价逻辑，与航运互补） ============
  transport: {
    label: "🚚 物流/港口/航空",
    segOrder: ["快递/物流", "港口", "航空/机场", "铁路/公路"],
    stocks: [
      // —— 默认自选 ——
      {name:"顺丰控股", code:"002352", seg:"快递/物流", note:"快递龙头，时效件+国际", def:true},
      {name:"韵达股份", code:"002120", seg:"快递/物流", note:"快递小盘，价格战出清受益[弹性]", def:true},
      {name:"圆通速递", code:"600233", seg:"快递/物流", note:"快递龙头，成本改善", def:true},
      {name:"申通快递", code:"002468", seg:"快递/物流", note:"快递小盘，产能扩张[弹性]", def:true},
      {name:"密尔克卫", code:"603713", seg:"快递/物流", note:"化工物流龙头[弹性]", def:true},
      {name:"嘉友国际", code:"603871", seg:"快递/物流", note:"跨境陆港物流（非洲/中亚）[弹性]", def:true},
      {name:"南京港", code:"002040", seg:"港口", note:"长江内河港口，小盘[弹性]", def:true},
      {name:"唐山港", code:"601000", seg:"港口", note:"北方干散货港口，高股息", def:true},
      {name:"春秋航空", code:"601021", seg:"航空/机场", note:"低成本航空龙头，盈利稳定", def:true},
      {name:"吉祥航空", code:"603885", seg:"航空/机场", note:"民营航空，弹性大[弹性]", def:true},
      {name:"华夏航空", code:"002928", seg:"航空/机场", note:"支线航空小盘[弹性]", def:true},
      {name:"深圳机场", code:"000089", seg:"航空/机场", note:"深圳机场，国际航线弹性", def:true},
      {name:"白云机场", code:"600004", seg:"航空/机场", note:"白云机场，免税+国际客流", def:true},
      {name:"招商公路", code:"001965", seg:"铁路/公路", note:"高速公路运营龙头，高股息", def:true},
      {name:"山东高速", code:"600350", seg:"铁路/公路", note:"高速+轨交，高股息", def:true},
      // —— 备选池 ——
      {name:"中国国航", code:"601111", seg:"航空/机场", note:"国际航线占比高，油价敏感", def:false},
      {name:"南方航空", code:"600029", seg:"航空/机场", note:"机队规模最大", def:false},
      {name:"上海机场", code:"600009", seg:"航空/机场", note:"国际枢纽+免税", def:false},
      {name:"京沪高铁", code:"601816", seg:"铁路/公路", note:"黄金线路，现金流优", def:false},
      {name:"大秦铁路", code:"601006", seg:"铁路/公路", note:"煤运干线，高股息", def:false},
      {name:"宁沪高速", code:"600377", seg:"铁路/公路", note:"沪宁高速，高股息", def:false},
      {name:"上港集团", code:"600018", seg:"港口", note:"集装箱吞吐全球第一", def:false}
    ,
      // —— 原「🔥 一年涨停≥10 次」「🐲 龙虎榜 · 涨停板（监控池）」并入（2026-11-06，按东财行业归档；def:false = 备选池）——
      {name:"三羊马", code:"001317", seg:"铁路/公路", note:"原「一年涨停≥10次」池 · 行业 铁路公路 · 近一年涨停 12 次（末日 2026-09-24）· 流通 56.5 亿", def:false, board:"main"},
      {name:"龙洲股份", code:"002682", seg:"快递/物流", note:"原「一年涨停≥10次」池 · 行业 物流 · 近一年涨停 15 次（末日 2026-08-17）· 流通 27.8 亿", def:false, board:"main"},
      {name:"*ST瑞茂", code:"600180", seg:"快递/物流", note:"原「一年涨停≥10次」池 · 行业 物流 · 近一年涨停 20 次（末日 2026-09-14）· 流通 15.4 亿 · **⚠ ST**", def:false, board:"main"},
      {name:"大众交通", code:"600611", seg:"铁路/公路", note:"原「一年涨停≥10次」池 · 行业 铁路公路 · 近一年涨停 10 次（末日 2026-09-03）· 流通 66.6 亿", def:false, board:"main"},
      {name:"ST海钦", code:"600753", seg:"快递/物流", note:"原「一年涨停≥10次」池 · 行业 物流 · 近一年涨停 14 次（末日 2026-07-02）· 流通 31.1 亿 · **⚠ ST**", def:false, board:"main"}
    ,
      {name:"东方嘉盛", code:"002889", seg:"快递/物流", note:"2连板 · 封单1.77亿 · 成交1.56亿 · +9.99% · 东财行业 物流（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"},
      {name:"龙江交通", code:"601188", seg:"铁路/公路", note:"2连板 · 封单0.08亿 · 成交4.79亿 · +9.97% · 龙虎榜净买0.90亿（买1.70亿/卖0.80亿） · 当日+10.12% · 东财行业 铁路公路（自动补链 2026-11-09）", def:false, board:"main", auto:"chainfill", added:"2026-11-09"}
    ]
  },
  // ============ 矢量网络分析仪 VNA（2026-09-24 新增） ============
  /* 逻辑：AI 算力集群向 800G/1.6T 迭代，单通道 SerDes 迈入 112G/224G，
   * 高速连接器/背板线缆/多层高端 PCB 的阻抗偏差会引发反射·损耗·相位畸变，
   * **只看幅度的普通测试仪器不够用** → 需要同时测「幅度+相位」的 VNA 做信号完整性验证。
   * 触发事件：2026-09-23 市场传高频高速 VNA 供货紧张 + 华泰证券研报（测试设备量价齐升），
   * 当日板块集体逆市大涨（优利德/普源精电 20cm 涨停、东方中科 10cm 涨停、鼎阳科技 9/16 起累涨近 70%）。
   * ⚠ 与所有概念池一样：本池只是**观察名单**，不是买入清单；其中多数标的 VNA 收入占比很低
   *   （优利德自述 VNA 收入占主营不足 1%），题材波动大。 */
  vna: {
    label: "📡 矢量网络分析仪(VNA)",
    segOrder: ["整机/自研VNA", "仪器分销/测试系统", "上游射频器件", "下游需求(测试对象)"],
    stocks: [
      // —— 整机自研 VNA（核心） ——
      {name:"电科思仪", code:"301689", seg:"整机/自研VNA", note:"VNA 国内市占第一(~14%)，120GHz 高端矢网，军工科研主力；上市 10 日累涨 336%", def:true},
      {name:"鼎阳科技", code:"688112", seg:"整机/自研VNA", note:"VNA 市占第三(~3.6%)，50GHz 矢网，光模块测试放量；本轮龙头，9/16 起累涨近 70%", def:true},
      {name:"普源精电", code:"688337", seg:"整机/自研VNA", note:"VNA 市占第二(~7.6%)，DNA6000-R 无屏矢网覆盖 5kHz–26.5GHz", def:true},
      {name:"优利德", code:"688628", seg:"整机/自研VNA", note:"VNA4000/3000 系列 100kHz–9GHz；公司公告 VNA 收入占主营**不足 1%**，业绩不构成重大影响", def:true},
      {name:"坤恒顺维", code:"688283", seg:"整机/自研VNA", note:"主打信道仿真仪，VNA 已完成关键技术攻关、处样机研制定型阶段", def:true},
      {name:"创远信科", code:"920961", seg:"整机/自研VNA", note:"北证；可量产 110G 高频 VNA，面向光通信客户供货", def:false},
      // —— 仪器分销 / 射频测试系统 ——
      {name:"东方中科", code:"002819", seg:"仪器分销/测试系统", note:"电子测量仪器分销 + 自研射频测试系统，VNA 平台服务商", def:true},
      {name:"思林杰", code:"688115", seg:"仪器分销/测试系统", note:"射频模块自动化测试工装、测试系统集成", def:false},
      {name:"皖仪科技", code:"688600", seg:"仪器分销/测试系统", note:"科学仪器，微波射频检测设备配套", def:false},
      // —— 上游射频微波器件 ——
      {name:"雷电微力", code:"301050", seg:"上游射频器件", note:"毫米波微波器件，VNA 仪器上游硬件元器件", def:true},
      {name:"ST亚光", code:"300123", seg:"上游射频器件", note:"毫米波射频组件，供给测试仪器厂商", def:true},
      {name:"国博电子", code:"688375", seg:"上游射频器件", note:"微波 T/R 组件，电科系射频器件供应链", def:false},
      // —— 下游需求：VNA 的采购方 / 测试对象（已在其他链中的按代码去重） ——
      {name:"沪电股份", code:"002463", seg:"下游需求(测试对象)", note:"AI 服务器高速 PCB 龙头，大量采购 VNA 做信号完整性测试", def:false},
      {name:"新易盛", code:"300502", seg:"下游需求(测试对象)", note:"高速光模块，研发量产刚需 VNA 检测", def:false},
      {name:"中航光电", code:"002179", seg:"下游需求(测试对象)", note:"高速射频连接器，VNA 主要测试对象之一", def:false}
    ]
  },
  /* ========== MLCC/被动元件（2026-10-01 新增） ==========
   * 用户要求"补充 MLCC 相关的股票"。MLCC（多层陶瓷电容）纯标的少、上游是粉体与耗材，
   * 所以这条链按"本体 → 上游 → 相邻被动元件"分四段：既覆盖 MLCC 全链，也把铝电解/薄膜电容、
   * 电感/晶振这些**同一批下游需求（消费电子/汽车/新能源/军工）**的被动元件放进来看。
   * ⚠ 每条 note 只写**业务与产业链位置**（定性），不写营收/净利数字 —— 那些没有当场核过的数不进池子。
   * 跨链复用（同一代码也在别的链里）：火炬电子/鸿远电子/宏达电子（defense 军工电子）、国瓷材料（chem 新材料）。 */
  mlcc: {
    label: "📦 MLCC/被动元件",
    segOrder: ["MLCC 制造", "上游粉体/耗材", "电容(铝电解/薄膜)", "电感/晶振"],
    stocks: [
      // —— MLCC 本体：民用 + 军用 + 高值细分 ——
      {name:"三环集团", code:"300408", seg:"MLCC 制造", note:"国内 MLCC 产能龙头之一（大尺寸/高容为主），另有陶瓷封装基座、光纤陶瓷插芯", def:true},
      {name:"风华高科", code:"000636", seg:"MLCC 制造", note:"老牌片式 MLCC 龙头，MLCC+片式电阻+电感配套；祥和工业园扩产", def:true},
      {name:"火炬电子", code:"603678", seg:"MLCC 制造", note:"军用 MLCC 主力供应商（自研瓷料 + 器件），另有贸易与陶瓷材料", def:true},
      {name:"鸿远电子", code:"603267", seg:"MLCC 制造", note:"军用瓷介电容/MLCC，航天航空兵器配套为主", def:true},
      {name:"宏达电子", code:"300726", seg:"MLCC 制造", note:"钽电容为主 + 军用 MLCC，军工电子元器件平台", def:true},
      {name:"达利凯普", code:"301566", seg:"MLCC 制造", note:"射频微波瓷介电容器（MLCC 的高值细分），5G 基站/军工/医疗设备", def:true},
      // —— 上游：陶瓷粉体与电极粉、载带耗材 ——
      {name:"国瓷材料", code:"300285", seg:"上游粉体/耗材", note:"MLCC 陶瓷粉体（配方粉/介质粉）龙头，另有齿科、催化、氧化锆", def:true},
      {name:"博迁新材", code:"605376", seg:"上游粉体/耗材", note:"MLCC 电极用纳米镍粉/金属粉，国内主要供应商", def:true},
      {name:"洁美科技", code:"002859", seg:"上游粉体/耗材", note:"MLCC 载带/离型膜全球龙头（纸质载带 + 塑料载带 + 离型膜）", def:true},
      // —— 相邻电容：铝电解 / 薄膜（同一批下游，与 MLCC 互为替代/互补） ——
      {name:"艾华集团", code:"603989", seg:"电容(铝电解/薄膜)", note:"铝电解电容龙头（消费/工控/新能源），自供电极箔", def:true},
      {name:"江海股份", code:"002484", seg:"电容(铝电解/薄膜)", note:"铝电解 + 薄膜 + 超级电容三条产品线", def:true},
      {name:"法拉电子", code:"600563", seg:"电容(铝电解/薄膜)", note:"薄膜电容龙头（新能源车/光伏/风电）", def:true},
      {name:"铜峰电子", code:"600237", seg:"电容(铝电解/薄膜)", note:"薄膜电容 + 电容膜（BOPP）一体化", def:true},
      // —— 相邻被动元件：电感 / 晶振 ——
      {name:"顺络电子", code:"002138", seg:"电感/晶振", note:"片式电感龙头，LTCC/汽车电子/一体成型电感", def:true},
      {name:"麦捷科技", code:"300319", seg:"电感/晶振", note:"片式电感/一体成型电感 + 介质滤波器", def:true},
      {name:"泰晶科技", code:"603738", seg:"电感/晶振", note:"石英晶体谐振器/振荡器（晶振），国产替代", def:true}
    ]
  },
  // ============ 🌱 转基因/生物育种（2026-10-09 用户点名「补充转基因相关的股票到股票池」） ============
  /* 口径：东财概念板块 `BK0907`「转基因」20 只 **∪** 同花顺 885877 / 证券时报·数据宝转基因资金榜
   *   另列的 4 只（`300189` 神农种业 · `000505` 京粮控股 · `002004` 华邦健康 · `300233` 金城医药）
   *   = **24 只**（其中 7 只与 `agri`/`monitor` 跨链复用，净新增 17 只代码）。
   *   ★ **三个数据源的成分本来就不一致**（东财 20 / 同花顺自称 21 家 / 数据宝资金榜 17 只）——
   *     这是 2026-10-09 实测到的事实，不是笔误；`sectors_data.js` 里腾讯那份「转基因」板块
   *     （`pt02011335`）的领涨股 `300189` 甚至不在东财名单里 ⇒ 故取并集，并把分歧记在这里。
   *   ★ 每条 note 的业务口径都取自有出处的一手材料（新浪公司简介页 / 公司官网 / 公告 / 财联社 · 证券时报）。
   *     **关联弱、或公司自述不涉及的，note 里直说并标 `def:false`（不硬凑）**：
   *     `601952` 苏垦农发、`002170` 芭田股份 是**公司自述**"不涉及转基因"；`300197` 节能铁汉、
   *     `688526` 科前生物、`300233` 金城医药 查无业务证据 ⇒ 只按"板块成分"入池，**不当产业链环节用**。 */
  gmo: {
    label: "🌱 转基因/生物育种",
    segOrder: ["性状/育种", "农化/除草剂配套", "检测/生物技术", "种植/其他"],
    stocks: [
      // —— 性状 / 育种：转基因性状研发与种子（默认自选） ——
      {name:"大北农", code:"002385", seg:"性状/育种", note:"转基因性状龙头（已获批安全证书）+饲料", def:true},
      {name:"隆平高科", code:"000998", seg:"性状/育种", note:"种业龙头，玉米/水稻种子（转基因玉米）", def:true},
      {name:"登海种业", code:"002041", seg:"性状/育种", note:"玉米种业龙头，转基因品种", def:true},
      {name:"神农种业", code:"300189", seg:"性状/育种", note:"杂交水稻种子育繁推销（原神农基因）", def:true},
      {name:"农发种业", code:"600313", seg:"性状/育种", note:"小麦玉米水稻种子，首个转基因玉米品种已审定", def:true},
      {name:"康农种业", code:"920403", seg:"性状/育种", note:"玉米种子育种销售，转基因玉米已示范推广", def:true},
      {name:"秋乐种业", code:"920087", seg:"性状/育种", note:"农作物种子育繁推销，推进转基因玉米品种试验", def:true},
      {name:"敦煌种业", code:"600354", seg:"性状/育种", note:"玉米制种，转基因玉米品种拟过国审初审", def:true},
      {name:"万向德农", code:"600371", seg:"性状/育种", note:"玉米种子（同花顺转基因板块龙头股之一）", def:true},
      {name:"国投丰乐", code:"000713", seg:"性状/育种", note:"种子+农化（国投系）", def:true},
      {name:"ST荃银", code:"300087", seg:"性状/育种", note:"水稻种业，中化系[弹性]", def:true},
      // —— 农化 / 除草剂配套：耐除草剂转基因作物的配套农药 ——
      {name:"新安股份", code:"600596", seg:"农化/除草剂配套", note:"草甘膦+硅基材料，配套转基因作物除草剂", def:true},
      {name:"颖泰生物", code:"920819", seg:"农化/除草剂配套", note:"农药原药制剂，子公司抗虫耐除草剂玉米获安全证书", def:true},
      {name:"华邦健康", code:"002004", seg:"农化/除草剂配套", note:"医药制剂+农药（颖泰生物母公司）", def:true},
      {name:"芭田股份", code:"002170", seg:"农化/除草剂配套", note:"复合肥/磷化工（公司自述不涉及转基因种子）", def:false},
      // —— 检测 / 生物技术：转基因检测、植物/动物基因工程平台 ——
      {name:"禾元生物-U", code:"688765", seg:"检测/生物技术", note:"转基因水稻胚乳表达人血清白蛋白", def:true},
      {name:"托普云农", code:"301556", seg:"检测/生物技术", note:"农业检测仪器/物联网，产转基因检测试纸", def:true},
      {name:"南模生物", code:"688265", seg:"检测/生物技术", note:"基因修饰动物模型（转基因小鼠）", def:true},
      // —— 种植 / 其他：按板块成分收录，但关联弱或公司自述不涉及（备选池） ——
      {name:"苏垦农发", code:"601952", seg:"种植/其他", note:"农垦稻麦种植+种子（公司自述无转基因种植计划）", def:false},
      {name:"京粮控股", code:"000505", seg:"种植/其他", note:"油脂油料加工贸易（板块关联为间接）", def:false},
      {name:"节能铁汉", code:"300197", seg:"种植/其他", note:"生态修复/环境治理（板块关联未核实）", def:false},
      {name:"科前生物", code:"688526", seg:"种植/其他", note:"兽用生物制品/动物疫苗（板块关联未核实）", def:false},
      {name:"天康生物", code:"002100", seg:"种植/其他", note:"猪+疫苗+饲料", def:false},
      {name:"金城医药", code:"300233", seg:"种植/其他", note:"医药中间体/原料药（板块关联未核实）", def:false}
    ]
  },};
/* ========== 半导体设备/材料同步合并进 AI 算力与存储产业链（2026-08-23 新增）
 * semi 预设为唯一数据源：页面加载时按代码去重，把设备/材料股票并入 ai 与 storage，
 * seg 名称重映射为各预设统一的"半导体设备"/"半导体材料"，并自动加入 segOrder。
 * 幂等：已存在的代码不会重复添加；后续只需维护 semi 预设。 */
(function () {
  /* 半导体设备/材料/晶圆制造三类，semi 为唯一数据源：按代码去重并入 ai 与 storage。
   * seg 重映射为各预设统一的"半导体设备"/"半导体材料"/"晶圆制造"，并自动加入 segOrder。 */
  const SEG_MAP = { "设备-平台/核心": "半导体设备", "设备-量测/测试": "半导体设备", "晶圆制造/代工": "晶圆制造" };
  const remap = PRESETS.semi.stocks.map(function (st) {
    return {
      name: st.name, code: st.code,
      seg: SEG_MAP[st.seg] || "半导体材料",
      note: st.note, def: st.def
    };
  });
  ["ai", "storage"].forEach(function (k) {
    const t = PRESETS[k];
    const have = {};
    t.stocks.forEach(function (s) { have[s.code] = 1; });
    const add = remap.filter(function (s) { return !have[s.code]; });
    ["半导体设备", "半导体材料", "晶圆制造"].forEach(function (seg) {
      if (t.segOrder.indexOf(seg) < 0) t.segOrder.push(seg);
    });
    t.stocks.push.apply(t.stocks, add);
  });
})();
/* ========== 板块标注：科创板(688/689)与北证(4xx/8xx/920) ==========
 * 股票池**完整保留**（不再在加载时删除科创板/北证标的）；是否显示由「按用户隔离的交易权限」决定。
 * 每个标的补 board 字段：main / star(科创板 688/689) / bj(北证 4xx/8xx/920)。
 * 客户端按当前用户的 perm 配置过滤（见 /api/sync 的 perm 键与看板里的「科创板/北证」开关），
 * 默认：科创板可见、北证不可见 —— 不同用户可各自开通，互不影响。 */
const BOARD_RE = { star: /^(688|689)/, bj: /^([48]\d{5}|920)/ };
const boardOf = code => BOARD_RE.star.test(String(code || "")) ? "star" : BOARD_RE.bj.test(String(code || "")) ? "bj" : "main";
for (const k of Object.keys(PRESETS)) PRESETS[k].stocks.forEach(s => { s.board = boardOf(s.code); });

/* ========== 供应链分层（★ 2026-10-08 用户点名：「需要区分公司在供应链中的分层（上游、中游、下游）」） ==========
 * 口径（三档 + 一个显式的"无此分层"）：
 *   `up`   上游 = 原料 / 零部件 / 设备 / 材料 / IP·设计（**卖给中游**的那一层）
 *   `mid`  中游 = 器件 / 模组 / 整机 / 制造与封测（把上游的料做成可交付产品）
 *   `down` 下游 = 面向终端需求：应用 / 软件 / 运营 / 分销零售 / 需求侧
 *   `null` = 该环节**在这个框架里没有意义**（如券商各业务线、创新药按适应症分而不是按工序分）——
 *            显式写 `null` 而不是省略：`test_us_data.js` §4 要求每条链的**每个 segOrder 段**都有条目，
 *            于是"漏登记一个段"会红、"这个段不分层"是有记录的决定。二者不许混。
 * 查法只有一份实现：`tierOf(chain, seg)` / `tierOfStock(chain, code)`（下面），看板与测试都调它。
 * ⚠ 边界案例（有意的取舍，别当 bug）：
 *   · 机器人「减速器/丝杠」「电机/执行器」「传感器/灵巧手」= 上游（零部件）；「核心部件」那一档里
 *     既有集成（丝杠总成）也有部件，**按主口径记 `mid`**；「整机」= 下游（离终端最近）。
 *   · 军工「航空航天整机」= `mid`：整机厂是**系统集成商**（用户点名的分层是产业链工序，不是终端消费）；
 *     军工「船舶/兵器」同理。军工材料/元器件 = `up`，军工电子 = `up`，商业航天/无人机 = `mid`。
 *   · 「下游需求(测试对象)」（VNA 链）= `down`：那一段本来就是"谁在买仪器"。
 *   · `diamond` 链里的「珠宝零售/下游」段名已自带"下游"，这里与它一致记 `down`。 */
const TIER_LABEL = { up: "上游", mid: "中游", down: "下游" };
const SEG_TIER = {
  storage: { "设计/接口": "up", "半导体设备": "up", "半导体材料": "up", "封测": "mid", "模组/系统": "down", "分销": "down", "晶圆制造": "mid" },
  ai: { "AI芯片": "up", "服务器/整机": "mid", "光模块/光通信": "mid", "PCB/网络/连接": "mid", "液冷/电源/IDC": "mid", "AI应用/云软件": "down", "半导体设备": "up", "半导体材料": "up", "晶圆制造": "mid" },
  defense: { "航空航天整机": "mid", "军工电子/元器件": "up", "商业航天/无人机": "mid", "船舶/兵器": "mid", "军工材料": "up" },
  power: { "电网/特高压设备": "mid", "核电": "mid", "电力运营": "down", "风电": "mid", "电力信息化": "down", "储能": "mid" },
  /* 券商 = 服务业，没有产业链工序 ⇒ 整链显式不分层（null），避免"为了好看硬分三档" */
  broker: { "头部券商": null, "中型券商": null, "互联网金融": null },
  robot: { "整机": "down", "减速器/丝杠": "up", "电机/执行器": "up", "传感器/灵巧手": "up", "总成/结构件": "mid" },
  drug: { "创新药": null, "CXO": "mid", "疫苗/生物制品": null, "医疗器械": null, "中药": null },
  lithium: { "锂矿/锂盐": "up", "电池": "mid", "正极材料": "up", "负极材料": "up", "电解液/隔膜": "up", "结构件/设备": "up", "固态电池": "mid", "集流体/回收": "up" },
  semi: { "晶圆制造/代工": "mid", "设备-平台/核心": "up", "设备-量测/测试": "up", "材料-前驱体/光刻胶": "up", "材料-CMP/靶材/硅片": "up", "特气/石英/零部件": "up" },
  solar: { "硅料/硅片": "up", "电池/组件": "mid", "逆变器/设备": "mid", "制造设备": "up", "辅材/电站": "down" },
  /* `ess` = 🔋 储能产业链（2026-10-12 新增）：电芯/PCS/户储都是"把上游料做成可交付产品" ⇒ mid；
   *   温控与材料（结构件/BMS）是**卖给中游的零部件** ⇒ up。 */
  ess: { "电芯/电池": "mid", "PCS/系统集成": "mid", "户储/逆变器": "mid", "温控/配套": "up", "材料/配套": "up" },  /* 跨境电商（2026-10-14）：卖家/渠道=下游(down)、代运营=中游服务(mid)、内容导购=下游(down) */
  ecom: { "跨境电商/卖家": "down", "电商服务/代运营": "mid", "内容电商/导购": "down" },
  space: { "火箭/动力/结构": "up", "卫星制造/载荷": "up", "地面/测控/终端": "mid", "卫星应用/运营": "down", "材料/配套": "up" },
  metal: { "黄金": null, "白银": null, "铜": null, "铝": null, "稀土/磁材": "up", "小金属": "up", "超硬材料/培育钻石": "mid" },
  lowalt: { "eVTOL/整机": "mid", "无人机": "mid", "空管/基建/运营": "down", "核心部件": "up" },
  auto: { "整车": "down", "智能驾驶(芯片/域控)": "up", "激光雷达/传感器": "up", "线控底盘/零部件": "up" },
  consumer: { "果链/整机组装": "mid", "AI眼镜/可穿戴": "mid", "光学/面板": "up", "PCB/连接器": "up" },
  energy: { "煤炭": "up", "石油石化": "up", "油服": "mid" },
  finance: { "国有大行": null, "股份行/城商行": null, "保险": null },
  consume: { "白酒": null, "食品饮料": null, "家电/其他消费": null },
  chips: { "SoC/MCU": "up", "模拟芯片": "up", "功率半导体": "up", "射频/连接": "up", "CIS/分立": "up" },
  telecom: { "运营商": "down", "主设备/基站": "mid", "光缆/网络设备": "mid", "通信服务/物联网": "down" },
  game: { "游戏-研发/发行": "down", "游戏-平台/运营": "down", "影视/动漫": "down", "广告/营销/媒体": "down", "数字阅读/出版": "down" },
  shipping: { "集运/港口": "down", "油运/能源运输": "down", "干散货/特种": "down" },
  software: { "数据库/大数据": "down", "AI应用/办公": "down", "数据分析/数据要素": "down", "金融IT/行业软件": "down" },
  solid: { "电解质材料": "up", "正负极/隔膜": "up", "电池/电芯": "mid", "设备/其他": "up" },
  diamond: { "超硬材料/金刚石": "up", "培育钻石": "mid", "金刚石散热": "mid", "珠宝零售/下游": "down" },
  security: { "安全产品/服务": "down", "安全芯片/信创安全": "up", "数据安全/认证": "down" },
  fusion: { "超导材料/磁体": "up", "核心部件/真空室": "up", "电源/控制系统": "mid", "工程/低温": "mid" },
  agri: { "生猪养殖": "mid", "种业": "up", "饲料/动保": "up", "种植/农产品": "up" },
  gmo: { "性状/育种": "up", "农化/除草剂配套": "up", "检测/生物技术": "mid", "种植/其他": null },
  infra: { "建筑央国企/工程": "down", "建材/水泥": "up", "工程机械": "mid", "装饰/钢结构": "mid" },
  utility: { "水电/清洁能源": "down", "水务": "down", "燃气": "down", "环保": "down" },
  chem: { "化工龙头": "mid", "农化/化肥": "mid", "新材料": "up", "化纤/其他": "mid" },
  transport: { "快递/物流": "down", "港口": "down", "航空/机场": "down", "铁路/公路": "down" },
  vna: { "整机/自研VNA": "mid", "仪器分销/测试系统": "down", "上游射频器件": "up", "下游需求(测试对象)": "down" },
  mlcc: { "MLCC 制造": "mid", "上游粉体/耗材": "up", "电容(铝电解/薄膜)": "mid", "电感/晶振": "mid" },};
/* 分层查询的**唯一实现**（看板芯片 / 行内徽章 / 测试都走它，别在别处再写一份映射）。
 * ⚠ `ai`/`storage` 的 segOrder 是**动态**的：加载时会把 `semi` 的"设备/材料/晶圆制造"三段并进来
 *   （见本文件末尾那个 IIFE）⇒ SEG_TIER 里那三段必须同时登记在 `ai`/`storage` 与 `semi` 下。
 *   漏了不会报错，只会让并入的那几十只在看板上**没有分层徽章**（`test_us_data.js` §4 判它）。 */
function tierOf(chain, seg) {
  const m = SEG_TIER[chain];
  if (!m) return null;
  return Object.prototype.hasOwnProperty.call(m, seg) ? m[seg] : null;
}
function tierOfStock(chain, code) {
  const c = PRESETS[chain];
  if (!c) return null;
  const hit = (c.stocks || []).filter(s => s.code === code)[0];
  return hit ? tierOf(chain, hit.seg) : null;
}
const EM_FIELDS = "f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f25,f62,f66,f69,f72,f75,f78,f81,f84,f87,f184";
const EM_FLOW_KL = "https://push2.eastmoney.com/api/qt/stock/fflow/kline/get";
