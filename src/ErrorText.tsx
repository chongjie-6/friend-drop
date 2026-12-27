export default function ErrorText({ text }: { text: string }) {
  return text && <p className="error" role="alert">{text}</p>
}
