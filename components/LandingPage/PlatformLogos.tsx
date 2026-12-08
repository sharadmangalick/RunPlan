import Image from 'next/image'

export const GarminLogo = ({ className = "w-8 h-8" }: { className?: string }) => (
  <Image
    src="/garmin-connect-icon.png"
    alt="Garmin Connect"
    width={48}
    height={48}
    className={`${className} rounded-lg`}
  />
)
