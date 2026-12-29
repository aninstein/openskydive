import AppKit
import Vision

// Explicit teaching only. Resolve one simple Java call and its overload in
// the same editor. Never return source text, literal values or file names.
struct MethodLesson {
    static let receipt = "已定位方法声明"
    let signature:String
    let editor:AXUIElement
    let sourceID:Int
    let call:NSRange
    let declaration:NSRange
    let bounds:CGRect
    let target:CGRect

    static func ranges(_ signature:String, in source:String) -> (NSRange,NSRange)? {
        guard source.utf16.count<100000,
              signature.range(of:#"^[a-zA-Z_][a-zA-Z0-9_]{0,63}\((String|int|long)\)$"#,options:.regularExpression) != nil,
              let name=signature.split(separator:"(").first else {return nil}
        let type=signature.dropFirst(name.count+1).dropLast()
        let argument = type=="String" ? #""[^"\n\\]*""# : type=="long" ? #"-?\d+[lL]"# : #"-?\d+"#
        func unique(_ pattern:String)->NSRange? {
            guard let re=try? NSRegularExpression(pattern:pattern,options:.caseInsensitive) else {return nil}
            let hits=re.matches(in:source,range:NSRange(location:0,length:source.utf16.count))
            // OCR may fold Java identifiers to lower case. Reject any
            // ambiguous spelling, then require the exact case in source.
            guard hits.count==1,let exact=try? NSRegularExpression(pattern:pattern),
                  let match=exact.firstMatch(in:source,range:hits[0].range),
                  match.range==hits[0].range else {return nil}
            return match.range(at:1)
        }
        guard let call=unique(#"(?m)^[ \t]*(?:return[ \t]+|(?:\w+[ \t]+)?\w+[ \t]*=[ \t]*)?("# + name + #")\s*\(\s*"# + argument + #"\s*\)\s*;"#),
              let declaration=unique(#"(?m)^[ \t]*(?:(?:public|private|protected|static|final|synchronized)[ \t]+)*\w+[ \t]+("# + name + #")\s*\(\s*"# + type + #"\s+\w+\s*\)\s*\{"#)
        else {return nil}
        return (call,declaration)
    }
    static func rect(_ editor:AXUIElement, _ range:NSRange) -> CGRect? {
        var cf=CFRange(location:range.location,length:range.length)
        var ref:CFTypeRef?,box=CGRect.zero
        guard let value=AXValueCreate(.cfRange,&cf),
              AXUIElementCopyParameterizedAttributeValue(editor,kAXBoundsForRangeParameterizedAttribute as CFString,value,&ref) == .success,
              let ref,CFGetTypeID(ref)==AXValueGetTypeID(),
              AXValueGetValue(ref as! AXValue,.cgRect,&box),box.width>4,box.height>4 else {return nil}
        return box
    }
    static func resolve(_ signature:String, editor:AXUIElement, display:Display) async -> MethodLesson? {
        guard CGPreflightScreenCaptureAccess(),attribute(editor,kAXRoleAttribute) as? String=="AXTextArea",
              let label=attribute(editor,kAXDescriptionAttribute) as? String ?? attribute(editor,kAXTitleAttribute) as? String,
              label.hasSuffix(".java"),let area=elementRect(editor),
              let text=attribute(editor,kAXValueAttribute) as? String,
              let (call,declaration)=ranges(signature,in:text),
              let box=rect(editor,call),area.contains(box),display.bounds.contains(box) else {return nil}
        // Java AX can return a displaced baseline on secondary screens.
        // Require visual confirmation of the current line and horizontal span.
        let region=box.insetBy(dx:-350,dy:-90).intersection(area).intersection(display.bounds).integral
        let line=(text as NSString).substring(with:(text as NSString).lineRange(for:call)).trimmingCharacters(in:.whitespacesAndNewlines)
        guard let image=try? await Display(display.id,region:region,density:2).capture(),
              let target=await Task.detached(operation:{align(signature,line:line,box:box,region:region,image:image)}).value,
              area.contains(target),display.bounds.contains(target) else {return nil}
        let step=MethodLesson(signature:signature,editor:editor,sourceID:text.hashValue,call:call,declaration:declaration,bounds:box,target:target)
        return step.current() ? step:nil
    }
    private static func align(_ signature:String,line:String,box:CGRect,region:CGRect,image:CGImage)->CGRect? {
        let req=VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.recognitionLanguages=["en-US"]
        req.usesLanguageCorrection=false
        guard (try? VNImageRequestHandler(cgImage:image).perform([req])) != nil else {return nil}
        let name=String(signature.prefix(while:{$0 != "("}))
        // IDEA folds a trailing brace onto the return line. Vision can
        // confuse the two quote glyphs, but the literal itself must match.
        func canonical(_ s:String)->String {
            var value=s.filter{!$0.isWhitespace}.replacingOccurrences(of:"'",with:"\"")
            if value.hasSuffix(";}") {value.removeLast()}
            return value.replacingOccurrences(of:name,with:name,options:.caseInsensitive)
        }
        let expected=canonical(line)
        let hits=(req.results ?? []).compactMap { item -> CGRect? in
            guard let candidate=item.topCandidates(1).first,
                  canonical(candidate.string)==expected,
                  let range=candidate.string.range(of:name,options:.caseInsensitive),
                  let span=try? candidate.boundingBox(for:range)?.boundingBox else {return nil}
            let x=region.minX+span.minX*region.width+box.width/2
            let y=region.minY+(1-item.boundingBox.midY)*region.height
            guard abs(x-box.midX)<box.width*0.4,abs(y-box.midY)<box.height*3 else {return nil}
            return box.offsetBy(dx:0,dy:y-box.midY)
        }
        return hits.count==1 ? hits[0]:nil
    }
    func current() -> Bool {
        guard let text=attribute(editor,kAXValueAttribute) as? String, text.hashValue==sourceID,
              Self.rect(editor,call)==bounds else {return false}
        var hit:AXUIElement?
        return AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(),Float(target.midX),Float(target.midY),&hit) == .success &&
            hit.map{CFEqual($0,editor)}==true
    }
    func atDeclaration()->Bool {
        var range=CFRange()
        guard let value=attribute(editor,kAXSelectedTextRangeAttribute),CFGetTypeID(value)==AXValueGetTypeID(),
              AXValueGetValue(value as! AXValue,.cfRange,&range),range.length==0,
              range.location==declaration.location else {return false}
        return current()
    }
    var item:LessonFrame.Item {.init(role:"AXMethodCall",text:signature,rect:target)}
}
