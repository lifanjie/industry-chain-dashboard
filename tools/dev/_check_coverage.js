var fs=require('fs'),vm=require('vm');
var ps=fs.readFileSync('./data/presets.js','utf8');
var sb={};vm.createContext(sb);vm.runInContext(ps+';this.P=PRESETS;',sb);var P=sb.P;
var ss=fs.readFileSync('./data/sectors_data.js','utf8');
var sb2={};vm.createContext(sb2);vm.runInContext(ss+';this.S=SECTORS;',sb2);
var cm=sb2.S.chainMatch||{};
var sk=JSON.parse(fs.readFileSync('./data/sector_klines/20261009.json','utf8'));
var avail=new Set(Object.keys(sk.sectors));
var total=0,mapped=0,chains=0,mappedChains=0;
Object.keys(P).forEach(function(ck){
  var mi=cm[ck];if(!mi)return;chains++;
  var bc=null;
  (sb2.S.boards.industry||[]).forEach(function(b){if(b.name===mi.board)bc=b.code});
  (sb2.S.boards.concept||[]).forEach(function(b){if(b.name===mi.board)bc=b.code});
  var has=bc&&avail.has(bc);
  var stocks=P[ck].stocks||[];
  total+=stocks.length;
  if(has){mapped+=stocks.length;mappedChains++}
});
console.log('chains:',chains,'mapped_chains:',mappedChains);
console.log('total_stocks:',total,'mapped_stocks:',mapped,'pct:',Math.round(mapped/total*100)+'%');
console.log('avail_sector_codes:',avail.size);
