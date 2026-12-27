import Foundation

/// When the composer offers the full-screen editor: from the fourth line on, whether the owner broke the lines or the text wrapped.
public enum LongDraft {
    static let fromLine = 4

    /// How many lines a text box `height` tall shows. Rounded: the box's own line spacing is a little more than the font's line height.
    static func lines(height: CGFloat, lineHeight: CGFloat) -> Int {
        guard lineHeight > 0, height > 0 else { return 0 }
        return Int((height / lineHeight).rounded())
    }

    public static func isLong(height: CGFloat, lineHeight: CGFloat) -> Bool { lines(height: height, lineHeight: lineHeight) >= fromLine }
}
