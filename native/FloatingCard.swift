import AppKit
import SwiftUI
import Charts

// Transient content of Controls.page.result. No separate window, scripts or network.
struct FloatingCard: Decodable, Equatable {
    struct Point: Decodable, Equatable, Identifiable {
        let label:String
        let value:Double
        var id:String { label }
        var formatted:String { value.formatted(.number.precision(.fractionLength(0...6))) }
    }
    let title:String
    let summary:String
    var size = "large"
    var chart = "table"
    var points:[Point] = []
    var unit = ""

    // Status already belongs to the progress strip. A chart carries its own data.
    var hasContent:Bool {
        if !points.isEmpty {return true}
        let body=summary.trimmingCharacters(in:.whitespacesAndNewlines)
        let status=body.trimmingCharacters(in:CharacterSet(charactersIn:"。.!！"))
        return !body.isEmpty && !["任务回执","任务结果","已完成","完成","执行成功","未完成","已停止","已取消","执行失败"].contains(status)
    }

    func dimensions(in area:NSRect) -> NSSize {
        let scale:CGFloat = size == "small" ? 0.7 : size == "medium" ? 0.85 : 1
        let units = floor(min(area.height / 24, area.width / 9) * scale)
        return NSSize(width:units * 9,height:units * 16)
    }

    var plainText:String {
        ([title,summary] + points.map { $0.label + "  " + $0.formatted + unit }).joined(separator:"\n")
    }
}

struct FloatingCardView: View {
    let card:FloatingCard
    let width:CGFloat
    @State private var copied = false

    private var plot:some View {
        Chart(card.points) { item in
            if card.chart == "bar" {
                BarMark(x:.value("类别",item.label),y:.value(card.unit,item.value),width:.ratio(0.52))
                    .cornerRadius(3).foregroundStyle(.blue.gradient)
            } else {
                LineMark(x:.value("类别",item.label),y:.value(card.unit,item.value))
                    .lineStyle(.init(lineWidth:2.2,lineJoin:.round))
                    .symbol(.circle).symbolSize(22).foregroundStyle(.blue)
            }
        }
        .chartYAxis { AxisMarks(position:.leading,values:.automatic(desiredCount:4)) }
        .chartXAxis {
            AxisMarks(values:card.points.count <= 4 ? card.points.map(\.label) :
                      [card.points.first?.label ?? "",card.points.last?.label ?? ""]) { _ in AxisValueLabel() }
        }
        .frame(height: min(150,width * 0.46))
        .padding(.vertical,6)
    }

    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            HStack(alignment:.top) {
                Text(verbatim:card.title).font(.system(size:18,weight:.semibold)).fixedSize(horizontal:false,vertical:true)
                Spacer(minLength:2)
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(card.plainText,forType:.string)
                    copied = true
                } label: {
                    Image(systemName:copied ? "checkmark" : "doc.on.doc").frame(width:22,height:22)
                }.buttonStyle(.plain).foregroundStyle(.secondary).help("复制卡片")
            }
            Text(verbatim:card.summary).textSelection(.enabled).lineSpacing(4)
                .font(.system(size:14)).fixedSize(horizontal:false,vertical:true)
            if !card.points.isEmpty {
                VStack(spacing:10) {
                    if card.chart != "table" && card.points.count >= 2 { plot }
                    ForEach(card.points) { item in
                        if item.id != card.points.first?.id { Divider() }
                        HStack(alignment:.firstTextBaseline) {
                            Text(verbatim:item.label).foregroundStyle(.secondary)
                            Spacer(minLength:4)
                            Text(verbatim:item.formatted + card.unit).fontWeight(.medium).monospacedDigit()
                        }.font(.system(size:13)).textSelection(.enabled)
                    }
                }
                .padding(12)
                .background(.primary.opacity(0.045),in:RoundedRectangle(cornerRadius:13,style:.continuous))
            }
        }.frame(width:width,alignment:.leading).fixedSize(horizontal:false,vertical:true)
    }
}
